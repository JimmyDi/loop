import { toCodemodeIdentifier } from "@earendil-works/pi-codemode";
import type { CodemodeTool } from "@earendil-works/pi-codemode";
import type { AgentTool } from "@loop/agent";

import { textWithinBudget } from "../context-budget";
import type { McpPromptServer } from "../mcp/mcp-manager";

export type ParameterSchema = { properties?: Record<string, unknown>; required?: string[] };

const DESCRIPTION_PREVIEW_TOKENS = 64;

type SearchOptions = { limit?: unknown; offset?: unknown; namespace?: unknown };

type ToolSummary = {
  name: string;
  description: string;
  descriptionTruncated?: true;
  namespace: string;
};

const termsOf = (text: string) =>
  new Set(
    text
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
      .toLowerCase()
      .match(/\p{Script=Han}+|[a-z0-9]+|[\p{L}\p{N}]+/gu) ?? [],
  );

export const suggestTools = (name: string, tools: readonly AgentTool[]) => {
  const query = name.slice(0, 128).toLowerCase();
  const distance = (candidate: string) => {
    const costs = Array.from({ length: query.length + 1 }, (_, i) => i);
    for (const char of candidate.slice(0, 128).toLowerCase()) {
      let previous = costs[0]!;
      costs[0] = previous + 1;
      for (let i = 1; i <= query.length; i++) {
        const current = costs[i]!;
        costs[i] = Math.min(
          current + 1,
          costs[i - 1]! + 1,
          previous + Number(query[i - 1] !== char),
        );
        previous = current;
      }
    }
    return costs[query.length]!;
  };
  const names = tools
    .map((tool) => toCodemodeIdentifier(tool.name))
    .map((name) => ({ name, score: distance(name) }))
    .sort((a, b) => a.score - b.score)
    .slice(0, 3);
  return names.length ? " Closest tools: " + names.map((row) => row.name).join(", ") : "";
};

/** Discovery stays inside the sandbox; only explicitly emitted matches enter model context. */
export const createCodemodeCatalog = (
  tools: readonly AgentTool[],
  servers: readonly McpPromptServer[],
  hint?: (message: string) => void,
): CodemodeTool[] => {
  const namespaces = new Map(
    servers.flatMap((server) => server.toolNames.map((name) => [name, server.id] as const)),
  );
  const records = tools.map((tool) => ({
    tool,
    name: toCodemodeIdentifier(tool.name),
    namespace: namespaces.get(tool.name) ?? "builtin",
  }));
  if (new Set(records.map((row) => row.name)).size !== records.length) {
    throw new Error("Codemode tool names collide after normalization");
  }
  const ids = [...new Set(records.map((row) => row.namespace))];
  const frequencies = new Map<string, number>();
  const index = records.map((row) => {
    const fields = Object.keys((row.tool.parameters as ParameterSchema).properties ?? {});
    const keys = termsOf([row.name, ...fields].join(" "));
    const text = [row.name, row.namespace, row.tool.description, ...fields].join(" ");
    const words = termsOf(text);
    for (const word of words) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
    return { row, keys, words, text: text.toLowerCase() };
  });
  const summary = ({ name, tool, namespace }: (typeof records)[number]): ToolSummary => {
    const description = textWithinBudget(tool.description, DESCRIPTION_PREVIEW_TOKENS);
    if (description.length === tool.description.length) return { name, description, namespace };
    return { name, description: description + "…", descriptionTruncated: true, namespace };
  };
  return [
    {
      name: "searchTools",
      spread: true,
      execute: (args) => {
        const [query, options] = args as [unknown, SearchOptions?];
        if (typeof query !== "string" || query.length > 1000)
          throw new Error("searchTools expects a query of at most 1000 characters");
        if (
          options !== undefined &&
          (!options || typeof options !== "object" || Array.isArray(options))
        )
          throw new Error("searchTools options must be an object");
        const limit = options?.limit ?? 10;
        if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > 50)
          throw new Error("searchTools limit must be between 1 and 50");
        const { offset = 0 } = options ?? {};
        if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0)
          throw new Error("searchTools offset must be a non-negative safe integer");
        if (options?.namespace !== undefined && typeof options.namespace !== "string")
          throw new Error("searchTools namespace must be a server ID");
        const normalized = query.trim().toLowerCase();
        const terms = [...termsOf(query)].map((term) => ({
          term,
          weight: Math.log(1 + (records.length + 1) / ((frequencies.get(term) ?? 0) + 1)),
        }));
        const matches = index
          .filter(({ row }) => !options?.namespace || row.namespace === options.namespace)
          .map(({ row, keys, words, text }) => {
            let score = row.name.toLowerCase() === normalized ? Number.MAX_SAFE_INTEGER : 0;
            for (const { term, weight } of terms) {
              if (keys.has(term)) score += 2 * weight;
              else if (words.has(term)) score += weight;
              else if (text.includes(term)) score += 0.25;
            }
            return { row, score };
          })
          .filter(({ score }) => !normalized || score > 0)
          .sort((a, b) => b.score - a.score || a.row.name.localeCompare(b.row.name))
          .slice(offset, offset + limit)
          .map(({ row }) => summary(row));
        hint?.(
          matches.length || offset > 0
            ? ""
            : 'No matches. Try searchTools("", {namespace: serverId, limit: 3}). Namespaces: ' +
                (ids.join(", ").slice(0, 500) || "none"),
        );
        return matches;
      },
    },
    {
      name: "describeTool",
      execute: (name) => {
        const row = records.find((row) => row.name === name || row.tool.name === name);
        if (!row)
          throw new Error(
            "Unknown tool; use searchTools or ALL_TOOLS." +
              suggestTools(typeof name === "string" ? name : "", tools),
          );
        return {
          name: row.name,
          description: row.tool.description,
          namespace: row.namespace,
          parameters: structuredClone(row.tool.parameters),
        };
      },
    },
    {
      name: "describeNamespace",
      execute: (namespace) => {
        if (typeof namespace !== "string") throw new Error("Expected a server ID");
        return records.filter((row) => row.namespace === namespace).map(summary);
      },
    },
  ];
};

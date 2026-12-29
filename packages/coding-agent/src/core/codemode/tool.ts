import {
  CODEMODE_OPTIONS_PREFIX,
  CodemodeSandbox,
  parseCodemodeSource,
} from "@earendil-works/pi-codemode";
import type { AgentTool } from "@loop/agent";

import type { PermissionTool } from "../approvals/tool-approvals";
import { McpAttempts } from "../mcp/mcp-attempts";
import { McpToolResultError } from "../mcp/connection-errors";
import type { McpPromptServer } from "../mcp/mcp-manager";
import { validateSessionToolArguments } from "../model-runtime";
import { createCodemodeCatalog, type ParameterSchema, suggestTools } from "./catalog";
import { renderCodemodeOutput } from "./output";

const MAX_SCRIPT_BYTES = 64 * 1024;
const MAX_CALLS = 64;
const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_TIMEOUT_MS = 60 * 60_000;

const parseScript = (source: string) => {
  const first = source.split("\n", 1)[0]!.trimStart();
  if (!first.startsWith(CODEMODE_OPTIONS_PREFIX))
    return { ...parseCodemodeSource(source), strict: true };
  let options;
  try {
    options = JSON.parse(first.slice(CODEMODE_OPTIONS_PREFIX.length));
  } catch {
    throw new Error("@options must be valid JSON");
  }
  if (typeof options?.strict_output === "undefined")
    return { ...parseCodemodeSource(source), strict: true };
  const { strict_output, ...rest } = options;
  if (typeof strict_output !== "boolean") throw new Error("strict_output must be boolean");
  const newline = source.indexOf("\n");
  const body = newline < 0 ? "" : source.slice(newline);
  return {
    ...parseCodemodeSource(CODEMODE_OPTIONS_PREFIX + " " + JSON.stringify(rest) + body),
    strict: strict_output,
  };
};

const validate = (tool: AgentTool, input: unknown) => {
  try {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new Error("Tool arguments must be an object");
    return validateSessionToolArguments(tool, input as Record<string, unknown>, "nested");
  } catch (error) {
    const { required, properties } = tool.parameters as ParameterSchema;
    const fields = Object.entries(properties ?? {}).map(([key, value]) => {
      const field = value as { type?: unknown };
      return (
        key +
        (Array.isArray(required) && required.includes(key) ? "" : "?") +
        ": " +
        (field?.type ?? "unknown")
      );
    });
    throw new Error(
      "Parameters for " +
        tool.name +
        " (? optional): " +
        fields.join(", ").slice(0, 450) +
        "\n" +
        (error instanceof Error ? error.message : String(error)).slice(0, 400),
    );
  }
};

/** The script receives only isolated JSON tool bridges, never host runtime objects. */
export const createCodemodeTool = (
  tools: readonly AgentTool[],
  servers: readonly McpPromptServer[],
  scriptTools: readonly AgentTool[] = [],
  attempts = new McpAttempts(),
): PermissionTool => ({
  name: "codemode",
  displayName: "Codemode",
  description:
    "Run JavaScript in an isolated QuickJS worker to discover, call and filter tools, including MCPs. Submit {code: raw JavaScript}. Top-level await and return work. No Node, filesystem, fetch, imports or timers. " +
    "Start with await searchTools(query, {limit: 3, offset: 0}). Optionally set namespace to a server ID. Use an empty query to browse. Limit is 1–50 (default 10). Increase offset to page through matches. " +
    "searchTools and await describeNamespace(serverId) return names and description previews marked descriptionTruncated when shortened. Keep full lists and ALL_TOOLS (all names/descriptions) local. " +
    "Read instructions and parameters with await describeTool(name) for one selected tool. Emit large schemas separately from search results and return only needed fields. " +
    "Call await tools[name]({args}). MCP tools and built-in image results return {content: text/image blocks}. Other built-in results return text. Emit with text(value), image(block), or return. " +
    "Every nested call follows existing permissions and runs sequentially. Await calls. Pending calls are cancelled when the script ends. Maximum 64 calls per script. " +
    'Default script deadline is 5 minutes. For long-running tools, set the first line to // @options: {"timeout_ms": 720000} or another value up to 3600000 ms. Leave enough time for the tool call and approvals. ' +
    "Text output exceeding 20 KiB or 5000 tokens fails by default without returning partial text. Filter or paginate inside the script, or set strict_output: false in @options to allow a truncated preview. " +
    "Scripts start fresh. Values from store/load do not persist. Failures never retry or roll back earlier effects." +
    (scriptTools.length
      ? "\nScript-only tools: " +
        scriptTools.map((tool) => tool.name).join(", ") +
        ". Use describeTool(name) for their instructions and schema."
      : ""),
  parameters: {
    type: "object",
    properties: { code: { type: "string", description: "JavaScript async function body" } },
    required: ["code"],
    additionalProperties: false,
  },
  execute: async (args, signal, approval) => {
    if (typeof args.code !== "string" || Buffer.byteLength(args.code) > MAX_SCRIPT_BYTES)
      throw new Error("Codemode needs JavaScript source below 64 KiB");
    if (!approval?.executeNested) throw new Error("Codemode execution context is unavailable");
    const parsed = parseScript(args.code);
    const timeout = parsed.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (timeout > MAX_TIMEOUT_MS) throw new Error("Codemode timeout cannot exceed 60 minutes");
    const mcp = new Set(servers.flatMap((server) => server.toolNames));
    // A script can catch a rejection or queue the same call before the model sees the result.
    const uncertain = new Map<string, string>();
    const limits = new AbortController();
    let hint = "";
    let calls = 0;
    let queue: Promise<unknown> = Promise.resolve();
    const sandbox = new CodemodeSandbox({
      timeoutMs: timeout,
      memoryLimitBytes: 256 * 1024 * 1024,
      globals: createCodemodeCatalog(tools, servers, (message) => {
        hint = message;
      }),
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        execute: (input, context) => {
          if (++calls > MAX_CALLS) {
            const error = new Error("Codemode exceeded its 64-call limit");
            limits.abort(error);
            throw error;
          }
          const nestedSignal = AbortSignal.any([signal, context.signal]);
          const pending = queue.then(async () => {
            nestedSignal.throwIfAborted();
            const args = validate(tool, input);
            const operation = mcp.has(tool.name) ? attempts.operation(tool.name, args) : undefined;
            if (operation) {
              if (uncertain.has(operation))
                throw new Error(
                  "Duplicate MCP operation stopped. Check the previous outcome first.",
                );
              await attempts.before(operation, nestedSignal);
            }
            const content = await approval.executeNested!(tool, args, nestedSignal).catch(
              (error: unknown) => {
                if (operation && error instanceof McpToolResultError) {
                  attempts.failed(operation);
                  if (error.outcomeUnknown) uncertain.set(operation, tool.name);
                }
                throw error;
              },
            );
            if (operation) attempts.succeeded(operation);
            nestedSignal.throwIfAborted();
            return mcp.has(tool.name) || content.some((block) => block.type === "image")
              ? { content }
              : content
                  .filter((block) => block.type === "text")
                  .map((block) => block.text)
                  .join("\n");
          });
          queue = pending.catch(() => {});
          return pending;
        },
      })),
    });
    try {
      // Keep user declarations separate from the sandbox's tools and console parameters.
      const script = `return (async () => {
${parsed.code}
})();`;
      const result = await sandbox.execute(script, {
        signal: AbortSignal.any([signal, limits.signal]),
      });
      signal.throwIfAborted();
      if (!result.ok) {
        const missing = /tools\.([^\s]{1,128}) does not exist\./.exec(result.error.message);
        if (missing)
          result.error.message =
            suggestTools(missing[1]!, tools).trim() + "\n" + result.error.message;
      }
      const content = renderCodemodeOutput(result, parsed.options.maxOutputTokens, parsed.strict, [
        ...uncertain.values(),
      ]);
      if (hint && !calls) content.push({ type: "text", text: hint });
      if (!result.ok) {
        throw new Error(
          content
            .filter((block) => block.type === "text")
            .map((block) => block.text)
            .join("\n"),
        );
      }
      return content;
    } finally {
      await sandbox.close();
    }
  },
});

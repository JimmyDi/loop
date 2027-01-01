import {
  CODEMODE_OPTIONS_PREFIX,
  CodemodeSandbox,
  parseCodemodeSource,
} from "@earendil-works/pi-codemode";
import type { AgentTool } from "@loop/agent";

import type { PermissionTool } from "../approvals/tool-approvals";
import { McpDispatch, type RecoveryOptions } from "./mcp-dispatch";
import { McpCallBudget } from "../mcp/mcp-call-budget";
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
    return { ...parseCodemodeSource(source), strict: true, minimumMs: 0 };
  let options;
  try {
    options = JSON.parse(first.slice(CODEMODE_OPTIONS_PREFIX.length));
  } catch {
    throw new Error("@options must be valid JSON");
  }
  if (options?.strict_output === undefined && options?.mcp_call_budget_ms === undefined)
    return { ...parseCodemodeSource(source), strict: true, minimumMs: 0 };
  const { strict_output = true, mcp_call_budget_ms: minimumMs, ...rest } = options;
  if (minimumMs !== undefined && (!Number.isSafeInteger(minimumMs) || minimumMs <= 0))
    throw new Error("mcp_call_budget_ms must be a positive safe integer");
  if (typeof strict_output !== "boolean") throw new Error("strict_output must be boolean");
  const newline = source.indexOf("\n");
  const body = newline < 0 ? "" : source.slice(newline);
  return {
    ...parseCodemodeSource(CODEMODE_OPTIONS_PREFIX + " " + JSON.stringify(rest) + body),
    strict: strict_output,
    minimumMs: minimumMs ?? 0,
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
  options: RecoveryOptions = {},
): PermissionTool => {
  const mcp = new McpDispatch(tools, servers, validate, options);
  return {
    name: "codemode",
    displayName: "Codemode",
    description:
      "Run JavaScript in an isolated QuickJS worker to discover, call and filter tools, including MCPs. Submit {code: raw JavaScript}. Top-level await and return work. No Node, filesystem, fetch, imports or timers. " +
      "Start with await searchTools(query, {limit: 3, offset: 0}). Optionally set namespace to a server ID. Use an empty query to browse. Limit is 1–50 (default 10). Increase offset to page through matches. " +
      "searchTools and await describeNamespace(serverId) return names and description previews marked descriptionTruncated when shortened. Keep full lists and ALL_TOOLS (all names/descriptions) local. " +
      "Read instructions and parameters with await describeTool(name) for one selected tool. Emit large schemas separately from search results and return only needed fields. " +
      "Call await tools[name]({args}). MCP tools and built-in image results return {content: text/image blocks}. Other built-in results return text. Emit with text(value), image(block), or return. " +
      "Every nested call follows existing permissions and runs sequentially. Await calls. Pending calls are cancelled when the script ends. Maximum 64 calls per script. " +
      'Default script deadline is 5 minutes. For long-running tools, set the first line to // @options: {"timeout_ms": 720000} or another value up to 3600000 ms. Include transport and approvals in the deadline. Set mcp_call_budget_ms in @options to reserve a minimum time before each MCP call. ' +
      "Text output exceeding 20 KiB or 5000 tokens fails by default without returning partial text. Filter or paginate inside the script, or set strict_output: false in @options to allow a truncated preview. " +
      "Scripts start fresh. Values from store/load do not persist. Failures never replay or roll back earlier effects. Use await verifyMcp(operationNumber, name, args) for a read-only status check when directed by an MCP receipt." +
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
      const budget = new McpCallBudget(performance.now() + timeout, parsed.minimumMs);
      const dispatch = (
        child: AgentTool,
        parameters: Record<string, unknown>,
        childSignal: AbortSignal,
      ) => approval.executeNested!(child, parameters, childSignal, budget);
      const limits = new AbortController();
      let hint = "";
      let calls = 0;
      let queue: Promise<unknown> = Promise.resolve();
      const reserve = () => {
        if (++calls > MAX_CALLS) {
          const error = new Error("Codemode exceeded its 64-call limit");
          limits.abort(error);
          throw error;
        }
      };
      const schedule = <T>(child: AbortSignal, run: (signal: AbortSignal) => Promise<T>) => {
        reserve();
        const nested = AbortSignal.any([signal, child, limits.signal]);
        const pending = queue.then(() => {
          nested.throwIfAborted();
          return run(nested);
        });
        queue = pending.catch(() => {});
        return pending;
      };
      const sandbox = new CodemodeSandbox({
        timeoutMs: timeout,
        memoryLimitBytes: 256 * 1024 * 1024,
        globals: [
          {
            name: "verifyMcp",
            spread: true,
            execute: (input, context) =>
              schedule(context.signal, async (child) => ({
                content: await mcp.verify(input, child, dispatch),
              })),
          },
          ...createCodemodeCatalog(tools, servers, (message) => {
            hint = message;
          }),
        ],
        tools: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          execute: (input, context) =>
            schedule(context.signal, async (nestedSignal) => {
              const args = validate(tool, input);
              let first = true;
              const content = mcp.has(tool)
                ? await mcp.call(tool, args, nestedSignal, (child, parameters, childSignal) => {
                    if (!first) reserve();
                    first = false;
                    return dispatch(child, parameters, childSignal);
                  })
                : await approval.executeNested!(tool, args, nestedSignal);
              nestedSignal.throwIfAborted();
              return mcp.has(tool) || content.some((block) => block.type === "image")
                ? { content }
                : content
                    .filter((block) => block.type === "text")
                    .map((block) => block.text)
                    .join("\n");
            }),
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
        const content = renderCodemodeOutput(
          result,
          parsed.options.maxOutputTokens,
          parsed.strict,
          mcp.receipts(),
        );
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
  };
};

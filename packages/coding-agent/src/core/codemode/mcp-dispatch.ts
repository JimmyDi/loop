import { toCodemodeIdentifier } from "@earendil-works/pi-codemode";
import type { AgentTool } from "@loop/agent";

import type { ToolApprovalContext } from "../approvals/tool-approvals";
import { McpToolResultError } from "../mcp/connection-errors";
import { McpAttempts } from "../mcp/mcp-attempts";
import type { McpPromptServer } from "../mcp/mcp-manager";
import {
  McpRecovery,
  type McpRecoveryProgress,
  type McpRecoveryResolver,
} from "../mcp/mcp-recovery";
import type { McpTool } from "../mcp/mcp-tools";

type Dispatch = NonNullable<ToolApprovalContext["executeNested"]>;
type Tool = AgentTool & { mcp?: McpTool["mcp"] };
export type RecoveryOptions = {
  resolve?: McpRecoveryResolver;
  notify?: (progress: McpRecoveryProgress) => void;
};

/** Keep verification on the same validated, permission-checked bridge as ordinary calls. */
export class McpDispatch {
  private readonly attempts = new McpAttempts();
  private readonly recovery: McpRecovery;
  private readonly tools: Tool[];
  private readonly checks = new Map<string, number>();
  private readonly completed = new Set<string>();
  private readonly active = new Set<string>();

  constructor(
    tools: readonly AgentTool[],
    servers: readonly McpPromptServer[],
    private readonly validate: (tool: AgentTool, input: unknown) => Record<string, unknown>,
    private readonly options: RecoveryOptions,
  ) {
    const names = new Set(servers.flatMap((server) => server.toolNames));
    this.tools = tools.filter((tool) => names.has(tool.name));
    this.recovery = new McpRecovery(options.notify);
  }

  receipts() {
    return this.recovery.receipts();
  }

  has(tool: AgentTool) {
    return this.tools.includes(tool);
  }

  private identify(tool: Tool, args: Record<string, unknown>) {
    const native = tool.mcp;
    const resolution =
      native &&
      this.options.resolve?.({
        serverId: native.serverId,
        toolName: native.toolName,
        args: structuredClone(args),
      });
    const plan = resolution && "operationId" in resolution ? resolution : undefined;
    const readOnly =
      resolution &&
      !("operationId" in resolution) &&
      resolution.readOnly === true &&
      !native?.declaresWrite;
    const key =
      plan && native && plan.operationId
        ? this.attempts.operation("operation", { serverId: native.serverId, id: plan.operationId })
        : this.attempts.operation(tool.name, args);
    this.recovery.guard(key);
    if (this.completed.has(key))
      throw new Error("MCP operation already completed. Do not repeat it.");
    if (this.active.has(key)) throw new Error("MCP operation still in progress");
    return { key, plan, readOnly };
  }

  async call(tool: Tool, args: Record<string, unknown>, signal: AbortSignal, dispatch: Dispatch) {
    const { key, plan, readOnly } = this.identify(tool, args);
    const checkId = this.checks.get(key);
    if (checkId !== undefined && !this.recovery.resolved(checkId))
      return this.verify([checkId, tool.name, args], signal, dispatch);
    await this.attempts.before(key, signal);
    this.active.add(key);
    try {
      const content = await dispatch(tool, args, signal);
      this.attempts.succeeded(key);
      if (plan?.operationId) this.completed.add(key);
      return content;
    } catch (error) {
      if (!(error instanceof McpToolResultError)) throw error;
      this.attempts.failed(key);
      if (error.outcomeUnknown) {
        if (readOnly)
          throw new McpToolResultError(
            "MCP read-only call lost its result. No retry was performed. Retry the read with backoff if still needed.",
            false,
            error.retryable,
          );
        const id = this.recovery.unknown(tool.name, key);
        if (plan && !signal.aborted) {
          const probe = this.tools.find(
            (candidate) =>
              candidate.mcp?.serverId === tool.mcp?.serverId &&
              candidate.mcp?.toolName === plan.toolName,
          );
          const outcome = await this.recovery.automatic(
            id,
            signal,
            (child) => this.check(id, probe, plan.args, child, dispatch),
            plan.classify,
          );
          throw new Error("Original MCP result lost. " + outcome);
        }
      }
      throw error;
    } finally {
      this.active.delete(key);
    }
  }

  async verify(input: unknown, signal: AbortSignal, dispatch: Dispatch) {
    const [id, name, args] = input as unknown[];
    if (typeof id !== "number" || typeof name !== "string" || !this.recovery.source(id))
      throw new Error("Expected verifyMcp(operationNumber, toolName, args)");
    const probe = this.tools.find(
      (tool) => tool.name === name || toCodemodeIdentifier(tool.name) === name,
    );
    const checked = this.prepare(id, probe, args);
    return this.recovery.verify(id, signal, (child) => {
      this.checks.set(checked.key, id);
      return dispatch(checked.tool, checked.args, child);
    });
  }

  private async check(
    id: number,
    probe: Tool | undefined,
    input: unknown,
    signal: AbortSignal,
    dispatch: Dispatch,
  ) {
    const { tool, args, key } = this.prepare(id, probe, input);
    this.checks.set(key, id);
    return dispatch(tool, args, signal);
  }

  private prepare(id: number, tool: Tool | undefined, input: unknown) {
    if (!tool || tool.name === this.recovery.source(id) || tool.mcp?.declaresWrite)
      throw new Error("Use a different read-only MCP tool to check the outcome");
    const args = this.validate(tool, input);
    const { key, plan } = this.identify(tool, args);
    if (plan) throw new Error("A business operation cannot verify another operation");
    const prior = this.checks.get(key);
    if (prior !== undefined && prior !== id && !this.recovery.resolved(prior))
      throw new Error("Check already associated with another operation");
    return { tool, args, key };
  }
}

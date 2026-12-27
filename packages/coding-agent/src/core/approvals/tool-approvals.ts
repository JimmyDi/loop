import type { AgentEvent, AgentTool } from "@loop/agent";
import { PermissionError } from "../permissions/permission-error";
import type {
  ApprovalInput,
  ApprovalOperation,
  ApprovalRequestOptions,
  ApprovalResult,
} from "./types";

/** Host-only execution context, passed separately from model-provided arguments. */
export type ToolApprovalContext = {
  arguments: Record<string, unknown>;
  markExternalOutcomeUnknown?: () => void;
  /** Host-only bridge; scripts receive results, never this context or tool executors. */
  executeNested?: (
    tool: AgentTool,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<Awaited<ReturnType<AgentTool["execute"]>>>;
  request: (
    operation: ApprovalOperation,
    reason: string,
    signal?: AbortSignal,
    options?: Pick<ApprovalRequestOptions, "mcp" | "timeoutMs">,
  ) => Promise<ApprovalResult>;
};

export type PermissionTool = Omit<AgentTool, "execute"> & {
  displayName?: string;
  execute: (
    args: Record<string, unknown>,
    signal: AbortSignal,
    approval?: ToolApprovalContext,
  ) => ReturnType<AgentTool["execute"]>;
};

export type NestedToolEvent = {
  type: "nested_tool.started" | "nested_tool.completed";
  toolCallId: string;
  parentToolCallId: string;
  toolName: string;
  args?: Record<string, unknown>;
  result?: Awaited<ReturnType<AgentTool["execute"]>>;
  outcome?: "success" | "error" | "cancelled";
  error?: string;
};

/** Associates sequential tool execution with its core-observed call ID, without changing Agent. */
export class ToolApprovals {
  private call?: { id: string; name: string };
  private readonly unknownOutcomes = new Set<string>();

  constructor(
    private readonly request: (
      input: ApprovalInput,
      options: ApprovalRequestOptions,
    ) => Promise<ApprovalResult>,
    private readonly observe?: (event: NestedToolEvent) => void,
    private readonly beforeExecute?: (tool: AgentTool) => void,
    private readonly denied?: (toolCallId: string) => void,
  ) {}

  onEvent(event: AgentEvent): void {
    if (event.type === "tool_execution_start")
      this.call = { id: event.toolCallId, name: event.toolName };
    if (event.type === "tool_execution_end") this.call = undefined;
  }

  bind(tools: AgentTool[]): AgentTool[] {
    return tools.map((tool: PermissionTool) => ({
      ...tool,
      execute: async (args, signal) => {
        const call = this.call;
        this.call = undefined;
        if (!call || call.name !== tool.name) throw new Error("Tool call context is unavailable");
        return this.execute(tool, args, signal, call.id);
      },
    }));
  }

  private async execute(
    tool: PermissionTool,
    args: Record<string, unknown>,
    signal: AbortSignal,
    id: string,
  ): Promise<Awaited<ReturnType<AgentTool["execute"]>>> {
    this.beforeExecute?.(tool);
    const parameters = structuredClone(args);
    let active = true;
    let requested = false;
    let nested = 0;
    let recovering = false;
    try {
      signal.throwIfAborted();
      const result = await tool.execute(parameters, signal, {
        arguments: structuredClone(parameters),
        markExternalOutcomeUnknown: () => this.unknownOutcomes.add(tool.name),
        executeNested: async (child, childArgs, childSignal) => {
          signal.throwIfAborted();
          if (!active) throw new Error("Approval call context has expired");
          const toolCallId = id + "/" + ++nested;
          const details = { toolCallId, parentToolCallId: id, toolName: child.name };
          this.notify({ type: "nested_tool.started", ...details, args: childArgs });
          try {
            const result = await this.execute(
              child,
              childArgs,
              AbortSignal.any([signal, childSignal]),
              toolCallId,
            );
            this.notify({ type: "nested_tool.completed", ...details, result, outcome: "success" });
            return result;
          } catch (error) {
            this.notify({
              type: "nested_tool.completed",
              ...details,
              outcome: signal.aborted || childSignal.aborted ? "cancelled" : "error",
              error: String(error),
            });
            throw error;
          }
        },
        request: (operation, reason, operationSignal, options) => {
          signal.throwIfAborted();
          if (!active || requested) throw new Error("Approval call context has expired");
          requested = true;
          recovering =
            operation.kind === "mcp-tool" &&
            Boolean(options?.mcp) &&
            this.unknownOutcomes.has(tool.name);
          if (recovering && options?.mcp) {
            reason +=
              ". A previous call to this tool may have changed external state. Check that a new call will not duplicate the effect before approving.";
            options = { ...options, mcp: { ...options.mcp, requireFreshApproval: true } };
          }
          return this.request(
            { toolCallId: id, toolName: tool.name, reason, operation },
            {
              ...options,
              signal: operationSignal ? AbortSignal.any([signal, operationSignal]) : signal,
            },
          );
        },
      });
      if (recovering) this.unknownOutcomes.delete(tool.name);
      return result;
    } catch (error) {
      try {
        if (error instanceof PermissionError) this.denied?.(id);
      } catch {
        // An audit failure must preserve the original denial.
      }
      throw error;
    } finally {
      active = false;
    }
  }

  private notify(event: NestedToolEvent): void {
    try {
      this.observe?.(event);
    } catch {
      /* Observation never changes tool execution. */
    }
  }
}

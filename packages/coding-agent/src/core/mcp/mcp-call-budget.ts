import { McpAttempts } from "./mcp-attempts";

/** One script. Only successful calls contribute timings, excluding approval latency. */
export class McpCallBudget {
  private readonly durations = new Map<string, number>();

  constructor(
    private readonly deadline: number,
    private readonly minimumMs: number,
  ) {}

  forCall(name: string, args: Record<string, unknown>, timeoutMs: number) {
    const key = McpAttempts.operation(name, args);
    const estimate = Math.max(this.minimumMs, this.durations.get(key) ?? 0);
    return {
      check: () => {
        const required = Math.ceil(estimate);
        if (estimate >= timeoutMs)
          throw new Error(
            `MCP call not dispatched. The estimate of ${required} ms must be below the MCP call deadline of ${timeoutMs} ms. Request a shorter operation or review the call budget.`,
          );
        const remaining = this.deadline - performance.now();
        if (estimate >= remaining)
          throw new Error(
            `MCP call not dispatched. The estimate is ${required} ms with ${Math.max(0, Math.floor(remaining))} ms left. Continue in a new script without repeating completed actions.`,
          );
      },
      record: (durationMs: number) => {
        this.durations.set(key, durationMs);
      },
    };
  }
}

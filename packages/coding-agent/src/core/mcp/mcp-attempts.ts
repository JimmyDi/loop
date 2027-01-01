import { createHash } from "node:crypto";

const BACKOFF_MS = [1000, 2000, 4000];

/** Limit explicit retries within a prompt. Never schedule a tool invocation or retain its arguments. */
export class McpAttempts {
  private readonly failures = new Map<string, { count: number; at: number }>();

  static operation(name: string, args: Record<string, unknown>): string {
    const normalized = JSON.stringify([name, args], (_key, value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return value;
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, value[key]]),
      );
    });
    return createHash("sha256").update(normalized).digest("hex");
  }

  async before(operation: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const failure = this.failures.get(operation);
    if (!failure) return;
    const delay = BACKOFF_MS[failure.count - 1];
    if (delay === undefined)
      throw new Error(
        "MCP retry limit reached. Stop this operation and report what remains uncertain.",
      );
    const remaining = delay - (performance.now() - failure.at);
    if (remaining <= 0) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, Math.ceil(remaining));
      const cancel = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      signal.addEventListener("abort", cancel, { once: true });
    });
  }

  failed(operation: string): void {
    this.failures.set(operation, {
      count: (this.failures.get(operation)?.count ?? 0) + 1,
      at: performance.now(),
    });
  }

  succeeded(operation: string): void {
    this.failures.delete(operation);
  }
}

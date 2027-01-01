import { expect, test, vi } from "vitest";
import { McpAttempts } from "./mcp-attempts";

test("identical failed operations back off and stop after three model-requested retries", async () => {
  vi.useFakeTimers();
  try {
    const history = new McpAttempts();
    const signal = new AbortController().signal;
    const op = McpAttempts.operation("one", { a: 1, b: [true] });
    expect(op).toBe(McpAttempts.operation("one", { b: [true], a: 1 }));
    expect(op).not.toBe(McpAttempts.operation("two", { a: 1, b: [true] }));
    expect(op).not.toBe(McpAttempts.operation("one", { a: 2, b: [true] }));
    await history.before(op, signal);
    for (const delay of [1000, 2000, 4000]) {
      history.failed(op);
      const finished = vi.fn();
      const retry = history.before(op, signal).then(finished);
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(finished).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await retry;
    }
    history.failed(op);
    await expect(history.before(op, signal)).rejects.toThrow("retry limit");
    await history.before(McpAttempts.operation("one", {}), signal);
    history.succeeded(op);
    await history.before(op, signal);
    history.failed(op);
    const stop = new AbortController();
    const waiting = history.before(op, stop.signal);
    stop.abort();
    await expect(waiting).rejects.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

import { expect, test, vi } from "vitest";

import { withRequestTimeout } from "./request-timeout";

test("timeout cancels work and releases its timer even if the transport stalls", async () => {
  vi.useFakeTimers();
  try {
    const stalled = vi.fn((_signal: AbortSignal) => new Promise<void>(() => {}));
    const result = expect(withRequestTimeout(stalled, 50)).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(50);
    await result;
    expect(stalled.mock.calls[0]?.[0].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("caller cancellation is preserved and completed requests release their deadline", async () => {
  vi.useFakeTimers();
  try {
    const caller = new AbortController();
    const result = withRequestTimeout(
      async (signal) => {
        caller.abort();
        return signal.aborted;
      },
      50,
      caller.signal,
    );
    expect(await result).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

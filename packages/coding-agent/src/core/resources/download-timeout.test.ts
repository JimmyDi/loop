import { expect, test, vi } from "vitest";

import { withResourceTimeout } from "./download-timeout";

test("progress extends only the active operation and timeouts remain distinct from pause", async () => {
  vi.useFakeTimers();
  const stop = new AbortController();
  try {
    const run = withResourceTimeout(
      stop.signal,
      async (signal, refresh) => {
        vi.advanceTimersByTime(900);
        refresh();
        vi.advanceTimersByTime(900);
        expect(signal.aborted).toBe(false);
        vi.advanceTimersByTime(100);
        signal.throwIfAborted();
      },
      1000,
    );
    await expect(run).rejects.toMatchObject({ code: "download_timeout" });
    expect(stop.signal.aborted).toBe(false);
    await expect(
      withResourceTimeout(stop.signal, async (signal) => {
        stop.abort();
        signal.throwIfAborted();
      }),
    ).rejects.toBe(stop.signal.reason);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

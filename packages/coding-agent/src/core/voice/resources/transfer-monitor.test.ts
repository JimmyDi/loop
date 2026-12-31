import { expect, test, vi } from "vitest";
import { DiagnosticStore } from "../../diagnostics/store";
import { transferEvents } from "../../resources/download-timing";
import { TransferMonitor } from "./transfer-monitor";

test("keeps the retry and header timings during a long resume without counting cached bytes", async () => {
  vi.useFakeTimers();
  try {
    const trace = new DiagnosticStore().start({ module: "voice" });
    const monitor = new TransferMonitor(trace, {
      component: "asr",
      total: 10000,
      received: 0,
      retries: 0,
    });
    await monitor.run(async () => {
      monitor.progress(1000, 10000);
      transferEvents.getStore()?.({ kind: "retry", delayMs: 0 });
      transferEvents.getStore()?.({ kind: "headers", status: 206, tlsMs: 3 });
      for (let i = 1; i <= 40; i++) {
        vi.advanceTimersByTime(5000);
        monitor.progress(1000 + 50 * i, 10000);
      }
      monitor.failed();
    });
    const transfer = trace.summary()!.transfer!;
    expect(transfer.bytesPerSecond).toBe(10);
    expect(transfer.timeline!.length).toBeLessThanOrEqual(32);
    expect(transfer.timeline).toContainEqual(expect.objectContaining({ kind: "retry" }));
    expect(transfer.timeline).toContainEqual(
      expect.objectContaining({ kind: "headers", tlsMs: 3 }),
    );
    expect(transfer.timeline!.at(-1)).toMatchObject({ kind: "failed", received: 3000 });
  } finally {
    vi.useRealTimers();
  }
});

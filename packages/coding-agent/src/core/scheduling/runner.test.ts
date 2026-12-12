import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { executeScheduleRun } from "./runner";
import { ScheduleStore } from "./store";
import type { ScheduleHost, ScheduleRun } from "./types";

test("executeScheduleRun honors timeoutMinutes and passes explicit timeout reason on abort", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-schedule-runner-"));
  const store = new ScheduleStore(dir);
  let abortReason: unknown;
  const entered = Promise.withResolvers<void>();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const host: ScheduleHost = {
    available: () => true,
    execute: async (_run, attach, signal) => {
      await attach("session-timeout");
      entered.resolve();
      await new Promise<void>((resolve) => {
        signal.addEventListener(
          "abort",
          () => {
            abortReason = signal.reason;
            resolve();
          },
          { once: true },
        );
      });
      return "cancelled";
    },
  };
  const run: ScheduleRun = {
    id: "at-1000",
    scheduleId: "00000000-0000-4000-8000-000000000001",
    revision: 1,
    scheduledFor: 1000,
    source: "timer",
    status: "queued",
    input: {
      name: "Long task",
      prompt: "Do work",
      projectId: "proj",
      permission: "read-only",
      missed: "skip",
      timeoutMinutes: 2,
      trigger: { kind: "once", at: 1000 },
    },
  };
  try {
    const running = executeScheduleRun(run, new AbortController().signal, host, store);
    await entered.promise;
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    const finished = await running;
    expect(finished.status).toBe("interrupted");
    expect(finished.error).toBe("Schedule timed out after 2 minutes");
    expect(abortReason).toBeInstanceOf(Error);
    expect((abortReason as Error).message).toBe("Schedule timed out after 2 minutes");
  } finally {
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  }
});

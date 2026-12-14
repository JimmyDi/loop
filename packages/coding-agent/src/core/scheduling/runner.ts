import { resolveScheduleTimeoutMinutes } from "./time";
import type { ScheduleHost, ScheduleRun } from "./types";
import type { ScheduleStore } from "./store";

export const executeScheduleRun = async (
  run: ScheduleRun,
  signal: AbortSignal,
  host: ScheduleHost,
  store: ScheduleStore,
): Promise<ScheduleRun> => {
  run = { ...run, status: "running", startedAt: Date.now() };
  await store.saveRun(run);
  const timeoutMinutes = resolveScheduleTimeoutMinutes(run.input.timeoutMinutes);
  const timeoutMessage = `Schedule timed out after ${timeoutMinutes} minutes`;
  const timeoutController = new AbortController();
  const timeout = setTimeout(
    () => timeoutController.abort(new Error(timeoutMessage)),
    timeoutMinutes * 60_000,
  );
  timeout.unref?.();
  const executionSignal = AbortSignal.any([signal, timeoutController.signal]);
  try {
    executionSignal.throwIfAborted();
    run.status = await host.execute(
      structuredClone(run),
      async (sessionId) => {
        run.sessionId = sessionId;
        await store.saveRun(run);
      },
      executionSignal,
    );
    if (!signal.aborted && timeoutController.signal.aborted) {
      run.status = "interrupted";
      run.error = timeoutMessage;
    }
  } catch (error) {
    if (!signal.aborted && timeoutController.signal.aborted) {
      run.status = "interrupted";
      run.error = timeoutMessage;
    } else {
      run.status = signal.aborted ? "cancelled" : "failed";
      run.error = error instanceof Error ? error.message : String(error);
    }
  } finally {
    clearTimeout(timeout);
  }
  return { ...run, finishedAt: Date.now() };
};

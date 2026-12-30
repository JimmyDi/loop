import { ResourceDownloadError } from "./download-error";
import { installationIdleTimeoutMs } from "./download-policy";

// Each transfer has its own timer. Installation also bounds waits outside HTTP, such as cache locks.
export const withResourceTimeout = async <T>(
  signal: AbortSignal | undefined,
  run: (active: AbortSignal, refresh: () => void) => Promise<T>,
  timeoutMs = installationIdleTimeoutMs,
): Promise<T> => {
  signal?.throwIfAborted();
  const timeout = new AbortController();
  const active = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
  const timer = setTimeout(
    () => timeout.abort(new ResourceDownloadError("download_timeout")),
    timeoutMs,
  ).unref();
  try {
    return await run(active, () => timer.refresh());
  } catch (error) {
    active.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

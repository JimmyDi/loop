import { setTimeout as delay } from "node:timers/promises";

import { httpDownloadError, ResourceDownloadError } from "./download-error";
import { type DownloadPolicy, retryDelay } from "./download-policy";
import { withResourceTimeout } from "./download-timeout";
import { timedRequest, transferEvents } from "./download-timing";

const networkFailure = (error: unknown, signal: AbortSignal): never => {
  signal.throwIfAborted();
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof Error && "code" in cause && typeof cause.code === "string")
    transferEvents.getStore()?.({ kind: "error", reason: cause.code });
  if (error instanceof Error && error.name === "TimeoutError")
    throw new ResourceDownloadError("download_timeout", undefined, 0, { cause: error });
  throw new ResourceDownloadError("download_failed", undefined, 0, { cause: error });
};

const downloadUrl = (value: string | null, base?: URL): URL => {
  const url = value && URL.parse(value, base);
  if (!url || url.protocol !== "https:" || url.username || url.password)
    throw new ResourceDownloadError("download_source_rejected");
  return url;
};

export const fetchResource = async (
  url: string,
  signal: AbortSignal,
  policy: DownloadPolicy,
  offset = 0,
): Promise<Response> => {
  const headers = new Headers({ "Accept-Encoding": "identity" });
  if (offset) headers.set("Range", "bytes=" + offset + "-");
  let next = downloadUrl(url);
  const origin = next.origin;
  const allowed = policy.redirectsByOrigin[origin];
  if (!allowed) throw new ResourceDownloadError("download_source_rejected");
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    if (next.origin !== origin && !allowed.includes(next.origin))
      throw new ResourceDownloadError("download_source_rejected");
    const response: Response = await timedRequest(() =>
      fetch(next, { headers, signal, redirect: "manual" }),
    ).catch((error) => networkFailure(error, signal));
    if (response.status === 200 || response.status === 206) return response;
    await response.body?.cancel().catch(() => {});
    if (![301, 302, 303, 307, 308].includes(response.status)) throw httpDownloadError(response);
    if (redirects >= policy.maxRedirects)
      throw new ResourceDownloadError("download_redirect_limit");
    next = downloadUrl(response.headers.get("location"), next);
  }
};

export const readResourceBody = async (
  response: Response,
  signal: AbortSignal,
  consume: (chunk: Uint8Array) => void | Promise<void>,
) => {
  if (!response.body) throw new ResourceDownloadError("download_incomplete");
  const emit = transferEvents.getStore();
  const started = Date.now();
  const reader = response.body.getReader();
  const cancel = () => reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read().catch((error) => networkFailure(error, signal));
      signal.throwIfAborted();
      if (chunk.done) return;
      if (chunk.value.length) await consume(chunk.value);
    }
  } catch (error) {
    emit?.({ kind: "error", phase: "body", elapsedMs: Math.max(0, Date.now() - started) });
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    await cancel();
  }
};

export const retryDownload = async <T>(
  signal: AbortSignal | undefined,
  policy: DownloadPolicy,
  attempt: (active: AbortSignal, refresh: () => void) => Promise<T>,
): Promise<T> => {
  for (let retries = 0; ; retries++) {
    try {
      return await withResourceTimeout(signal, attempt, policy.timeoutMs);
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof ResourceDownloadError)) throw error;
      transferEvents.getStore()?.({ kind: "error", reason: error.code, status: error.status });
      if (!error.retryable) throw error;
      const wait = retryDelay(policy, retries, error.retryAfterMs);
      if (wait === undefined) throw error;
      transferEvents.getStore()?.({
        kind: "retry",
        delayMs: wait,
        status: error.status,
        reason: error.code,
      });
      await delay(wait, undefined, { signal });
    }
  }
};

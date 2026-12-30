import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { SourceLockFile } from "./source-lock-types";

const retryDelay = (value: string | null, attempt: number): number => {
  const seconds = Number(value);
  const requested = Number.isFinite(seconds)
    ? seconds * 1_000
    : Date.parse(value ?? "") - Date.now();
  return Math.min(60_000, Math.max(1_000 * 2 ** attempt, requested || 0));
};

export const fetchSource = async <T>(
  url: string,
  { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal },
  consume: (body: NonNullable<Response["body"]>) => Promise<T>,
): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(timeoutMs);
    let retryable = true;
    let wait = retryDelay(null, attempt);
    try {
      const response = await fetch(url, {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) {
        retryable = [408, 429].includes(response.status) || response.status >= 500;
        wait = retryDelay(response.headers.get("retry-after"), attempt);
        await response.body?.cancel().catch(() => {});
        throw new Error("HTTP " + response.status);
      }
      if (!response.body) throw new Error("Empty response body");
      return await consume(response.body);
    } catch (error) {
      signal?.throwIfAborted();
      if (!retryable || attempt === 3) throw error;
    }
    await delay(wait, undefined, { signal });
  }
};

export const downloadSourceFile = async (
  revision: string,
  file: SourceLockFile,
  signal: AbortSignal,
): Promise<Buffer> => {
  const [path, bytes, blob, digest] = file;
  // Intel retains the pinned upstream commit. Every file must match the reviewed source lock.
  const url = "https://raw.githubusercontent.com/intel/onnxruntime/" + revision + "/" + path;
  try {
    const data = await fetchSource(url, { timeoutMs: 60_000, signal }, async (body) => {
      const reader = body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          length += chunk.value.length;
          if (length > bytes) return;
          chunks.push(chunk.value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      return Buffer.concat(chunks);
    });
    if (data?.length !== bytes) throw new Error("Source integrity mismatch (size)");
    if (createHash("sha256").update(data).digest("hex") !== digest)
      throw new Error("Source integrity mismatch (sha256)");
    if (
      createHash("sha1")
        .update("blob " + data.length + "\0")
        .update(data)
        .digest("hex") !== blob
    )
      throw new Error("Source integrity mismatch (git-blob-sha1)");
    signal.throwIfAborted();
    return data;
  } catch (cause) {
    signal.throwIfAborted();
    throw new Error("ORT source download failed for " + path + " at " + revision, { cause });
  }
};

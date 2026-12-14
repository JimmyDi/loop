import { constants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import type { BrowserTransport } from "./browser-transport";

const maxBytes = 32 * 1024 * 1024;
const mime = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".svg", "image/svg+xml"],
  [".pdf", "application/pdf"],
  [".txt", "text/plain"],
  [".csv", "text/csv"],
  [".json", "application/json"],
  [".zip", "application/zip"],
  [".mp4", "video/mp4"],
  [".mp3", "audio/mpeg"],
  [".mov", "video/quicktime"],
  [".webm", "video/webm"],
]);

export const inspectBrowserFiles = async (paths: string[], signal: AbortSignal) => {
  const files = [];
  let total = 0;
  for (const path of paths) {
    signal.throwIfAborted();
    if (!isAbsolute(path)) throw new Error("Browser upload paths must be absolute");
    const canonical = await realpath(path);
    const info = await stat(canonical, { bigint: true });
    if (!info.isFile()) throw new Error("Browser uploads require regular files");
    total += Number(info.size);
    if (total > maxBytes) throw new Error("Browser uploads support up to 32 MiB per selection");
    files.push({ path: canonical, name: basename(path), info });
  }
  return files;
};

export const readBrowserFiles = async (
  files: Awaited<ReturnType<typeof inspectBrowserFiles>>,
  signal: AbortSignal,
) => {
  const result = [];
  for (const { path, name, info } of files) {
    signal.throwIfAborted();
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      const verify = async () => {
        const current = await file.stat({ bigint: true });
        if (
          !current.isFile() ||
          current.dev !== info.dev ||
          current.ino !== info.ino ||
          current.size !== info.size ||
          current.mtimeNs !== info.mtimeNs ||
          current.ctimeNs !== info.ctimeNs
        )
          throw new Error("Upload file changed after inspection. Select it again.");
      };
      await verify();
      const bytes = Buffer.alloc(Number(info.size));
      for (let offset = 0; offset < bytes.length; ) {
        signal.throwIfAborted();
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) throw new Error("Upload file changed while being read. Select it again.");
        offset += bytesRead;
      }
      await verify();
      result.push({
        name,
        type: mime.get(extname(name).toLowerCase()) ?? "",
        data: bytes.toString("base64"),
      });
    } finally {
      await file.close();
    }
  }
  return result;
};

export const waitForBrowserFiles = async (
  transport: BrowserTransport,
  request: { sessionId: string; reference?: string; expected?: Record<string, unknown> },
  signal: AbortSignal,
) => {
  const deadline = AbortSignal.timeout(60_000);
  try {
    const waiting = AbortSignal.any([signal, deadline]);
    while (true) {
      await delay(350, undefined, { signal: waiting });
      const result = await transport({ ...request, operation: "fileSelection" }, waiting).catch(
        (error: unknown) => {
          waiting.throwIfAborted();
          // A modal picker can temporarily block page evaluation on the host.
          if (error instanceof Error && error.message === "Browser operation timed out")
            return { waitingFor: "file selection" };
          throw error;
        },
      );
      if (!(result && typeof result === "object" && "waitingFor" in result)) return result;
    }
  } catch (error) {
    signal.throwIfAborted();
    if (!deadline.aborted) throw error;
    return { status: "timed-out" };
  }
};

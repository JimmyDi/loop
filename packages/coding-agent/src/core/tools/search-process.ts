import { spawn } from "node:child_process";
import { relative, sep } from "node:path";

import { MAX_BYTES } from "./truncate";

const SEARCH_TIMEOUT_MS = 5000;

export type SearchMatch = { path: string; line: number; text: string };
export type SearchResult = {
  status: "complete" | "limit_reached" | "timed_out";
  matches: SearchMatch[];
};

// With --null, filenames end in NUL even when they contain embedded newlines.
async function* readMatches(
  output: AsyncIterable<Buffer>,
  root: string,
): AsyncGenerator<SearchMatch> {
  let pending: Buffer = Buffer.alloc(0);
  for await (const chunk of output) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length) {
      const pathEnd = pending.indexOf(0);
      if (pathEnd < 0) break;
      const lineEnd = pending.indexOf(10, pathEnd + 1);
      if (lineEnd < 0) break;
      const numberEnd = pending.indexOf(58, pathEnd + 1);
      const filename = pending.toString("utf8", 0, pathEnd);
      yield {
        path: relative(root, filename).split(sep).join("/"),
        line: Number(pending.toString("ascii", pathEnd + 1, numberEnd)),
        text: pending.toString("utf8", numberEnd + 1, lineEnd).replace(/\r$/, ""),
      };
      pending = pending.subarray(lineEnd + 1);
    }
  }
}

export const runSearch = async (
  executable: string,
  args: string[],
  root: string,
  limit: number,
  signal: AbortSignal,
): Promise<SearchResult> => {
  signal.throwIfAborted();
  const child = spawn(executable, args, {
    cwd: root,
    env: process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {},
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let spawnFailed = false;
  child.on("error", () => {
    spawnFailed = true;
  });
  const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
  let diagnostic = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    diagnostic = (diagnostic + chunk).slice(0, 4096);
  });
  const stop = () => {
    child.kill("SIGKILL");
  };
  let status: SearchResult["status"] = "complete";
  const timer = setTimeout(() => {
    status = "timed_out";
    stop();
  }, SEARCH_TIMEOUT_MS);
  signal.addEventListener("abort", stop, { once: true });
  const matches: SearchMatch[] = [];
  let bytes = 0;

  try {
    for await (const match of readMatches(child.stdout, root)) {
      if (signal.aborted || status !== "complete") break;
      bytes += Buffer.byteLength(JSON.stringify(match)) + 1;
      if (bytes <= MAX_BYTES - 100) matches.push(match);
      if (bytes > MAX_BYTES - 100 || matches.length >= limit) {
        status = "limit_reached";
        clearTimeout(timer);
        stop();
        break;
      }
    }
    const code = await closed;
    signal.throwIfAborted();
    if (spawnFailed) throw new Error("Could not start the packaged ripgrep executable");
    if (status === "complete" && code !== 0 && code !== 1) {
      throw new Error(
        diagnostic.includes("regex parse error") || diagnostic.includes("error parsing regex")
          ? "Invalid search regular expression"
          : "Repository search failed while reading the requested scope",
      );
    }
    return { status, matches };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    stop();
    await closed;
  }
};

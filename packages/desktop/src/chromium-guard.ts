import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";

import { chromiumMarker } from "./chromium-process";

export type ChromiumInstance = { browser: Browser; close(): Promise<void>; touch?(): void };

const launchChromium = async (id: string, signal: AbortSignal) => {
  for (const channel of ["chrome", "msedge"] as const) {
    signal.throwIfAborted();
    try {
      return await chromium.launch({
        channel,
        headless: true,
        chromiumSandbox: true,
        timeout: 7_000,
        args: [chromiumMarker(id)],
      });
    } catch {
      // A desktop may have only one supported browser installed.
    }
  }
  throw new Error("Install Google Chrome or Microsoft Edge to use headless browser mode.");
};

export const createChromiumGuard = (
  entry: URL,
  { supervisorPipe, execArgv = [] }: { supervisorPipe?: number; execArgv?: string[] } = {},
) => {
  let endRun: (() => void) | undefined;
  let ending = false;

  return {
    shutdown() {
      ending = true;
      endRun?.();
    },
    async launch(reason: string): Promise<ChromiumInstance> {
      if (ending) throw new Error("Desktop browser is shutting down");
      const id = randomUUID();
      const args = [id, reason];
      if (supervisorPipe !== undefined) args.push("supervised");
      const child = fork(entry, args, {
        stdio: [supervisorPipe ?? "ignore", "ignore", "inherit", "ipc"],
        execArgv,
        windowsHide: true,
      });
      const ready = Promise.withResolvers<void>();
      const done = Promise.withResolvers<void>();
      const stopped = new AbortController();
      const send = (message: string) => {
        if (child.connected) child.send(message, () => {});
      };
      const end = () => {
        stopped.abort(new Error("Desktop browser is shutting down"));
        send("shutdown");
      };
      const pulse = setInterval(() => send("heartbeat"), 5_000).unref();
      const startup = setTimeout(
        () => ready.reject(new Error("Browser recovery startup timed out")),
        5_000,
      ).unref();
      const finished = () => {
        clearInterval(pulse);
        stopped.abort(new Error("Browser recovery process exited"));
        if (endRun === end) endRun = undefined;
        ready.reject(stopped.signal.reason);
        done.resolve();
      };
      child.once("error", finished);
      child.once("exit", finished);
      child.on("message", (message: unknown) => {
        if (message === "ready") ready.resolve();
        if (message === "stopped") {
          stopped.abort(new Error("Desktop browser was reclaimed"));
          done.resolve();
        }
      });
      endRun = end;
      let browser: Browser | undefined;
      let closing: Promise<void> | undefined;
      const close = () => {
        closing ??= (async () => {
          send("close");
          const closeBrowser = browser?.close().then(
            () => send("closed"),
            () => {},
          );
          if (!closeBrowser) send("closed");
          await done.promise;
        })();
        return closing;
      };
      try {
        await ready.promise;
        clearTimeout(startup);
        browser = await launchChromium(id, stopped.signal);
        browser.once("disconnected", () => void close());
        stopped.signal.throwIfAborted();
        send("started");
        return { browser, close, touch: () => send("activity") };
      } catch (error) {
        await close();
        throw error;
      } finally {
        clearTimeout(startup);
      }
    },
  };
};

import { fork } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import type { ServerActivity } from "@loop/web-ui";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { buildNative, publishNative } from "./development-native";
import { developmentUpdates } from "./development-updates";
import { watchDevelopment } from "./development-watch";

export const startBackend = async (send: (message: object) => void, onRestart: () => void) => {
  let child: ChildProcess;
  let address: string | undefined;
  let sequence = 0;
  let closed = false;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  const request = (
    action: string,
    stop = false,
    sessionId?: string,
    expectedTasks?: number,
  ): Promise<unknown> => {
    if (!address) return Promise.reject(new Error("Development backend is restarting"));
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      let expired = false;
      const timer = setTimeout(() => {
        expired = true;
        // A slow prepare can still lock the worker after this update has failed.
        if (action !== "prepare") pending.delete(id);
        reject(new Error("Backend command timed out"));
      }, 60_000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          if (expired && value === true && !closed) {
            void request("resume").catch((error) =>
              console.error("Unable to resume backend", error),
            );
            return;
          }
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      child.send({ id, action, stop, sessionId, expectedTasks }, (error) => {
        if (error) {
          pending.get(id)?.reject(error);
          pending.delete(id);
        }
      });
    });
  };
  const start = () =>
    new Promise<void>((resolveReady, rejectReady) => {
      const current = fork(new URL("./development-worker.ts", import.meta.url), [], {
        execArgv: [
          "--import",
          pathToFileURL(resolve(import.meta.dirname, "../node_modules/tsx/dist/loader.mjs")).href,
          "--conditions=loop-source",
        ],
        stdio: [
          "ignore",
          "inherit",
          "inherit",
          "ipc",
          ...(process.platform === "win32" ? [] : ["pipe" as const]),
        ],
        env: {
          ...process.env,
          LOOP_DESKTOP_SUPERVISOR_PIPE: process.platform === "win32" ? "0" : "1",
        },
      });
      child = current;
      const timeout = setTimeout(() => {
        current.kill();
        rejectReady(new Error("Backend startup timed out"));
      }, 40_000);
      current.on(
        "message",
        (message: {
          event?: string;
          url?: string;
          id: number;
          ok: boolean;
          value?: unknown;
          error?: string;
        }) => {
          if (current !== child) return;
          if (message.event === "browser_use") {
            send(message);
            return;
          }
          if (message.event === "ready") {
            clearTimeout(timeout);
            address = message.url;
            resolveReady();
            return;
          }
          const reply = pending.get(message.id);
          if (message.ok) reply?.resolve(message.value);
          else reply?.reject(new Error(message.error));
          pending.delete(message.id);
        },
      );
      current.on("error", (error) => {
        clearTimeout(timeout);
        rejectReady(error);
      });
      current.on("exit", () => {
        clearTimeout(timeout);
        rejectReady(new Error("Development backend exited"));
        if (current !== child) return;
        address = undefined;
        for (const reply of pending.values()) reply.reject(new Error("Development backend exited"));
        pending.clear();
      });
    });
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    const force = setTimeout(() => child.kill("SIGKILL"), 10_000);
    try {
      await request("shutdown").catch(() => child.kill());
      await exited;
    } finally {
      clearTimeout(force);
      address = undefined;
    }
  };
  await start().catch((error) => console.error("Backend startup failed. Save to retry.", error));
  const directory = process.env.LOOP_DESKTOP_DEV_BUILD;
  const updates = developmentUpdates({
    status: async () =>
      address
        ? ((await request("status")) as ServerActivity)
        : { tasks: 0, saving: false, requests: 0 },
    prepare: async (stop, expectedTasks) =>
      !address || (await request("prepare", stop, undefined, expectedTasks)) === true,
    resume: async () => {
      if (address) await request("resume");
    },
    build: async (signal) => {
      if (!directory) throw new Error("No development staging directory");
      await buildNative(directory, signal);
    },
    replace: async () => {
      if (!directory) throw new Error("No development staging directory");
      await publishNative(directory);
      send({ event: "quit" });
    },
    restart: async () => {
      onRestart();
      await stop();
      if (closed) return;
      await start();
      // Workspace and session streams reconnect automatically through the stable gateway.
    },
  });
  const unwatch = watchDevelopment(updates.changed, !!directory);
  return {
    pendingReads: updates.pendingReads,
    state: updates.state,
    updateNow: updates.updateNow,
    nativeAction: updates.nativeAction,
    url: () => address,
    request,
    browserResult: (message: object) => {
      if (child?.connected) child.send(message, () => {});
    },
    close: async () => {
      closed = true;
      unwatch();
      await updates.close();
      await stop();
    },
  };
};

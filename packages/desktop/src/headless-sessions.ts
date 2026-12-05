import { rm } from "node:fs/promises";
import type { HeadlessBrowserSession } from "@loop/web-ui";
import { chromium } from "playwright-core";
import type { Browser, BrowserContext } from "playwright-core";

import { watchBrowserMemory } from "./browser-memory-pressure";
import { browserProfileFile, readBrowserFile, writeBrowserFile } from "./browser-storage";
import { HeadlessPages, website } from "./headless-page";

const idleMs = 5 * 60_000;

type Entry = {
  state: HeadlessBrowserSession;
  cancel: AbortController;
  automation?: AbortController;
  executing?: boolean;
  ready?: Promise<HeadlessPages>;
  pages?: HeadlessPages;
  timer?: ReturnType<typeof setTimeout>;
  closing?: Promise<void>;
  discard?: boolean;
};

export const launchChromium = async () => {
  for (const channel of ["chrome", "msedge"] as const) {
    try {
      return await chromium.launch({
        channel,
        headless: true,
        chromiumSandbox: true,
        timeout: 7_000,
      });
    } catch {
      // A desktop can have only one of these channels installed.
    }
  }
  throw new Error("Install Google Chrome or Microsoft Edge to use headless browser mode.");
};

export const createHeadlessSessions = (
  data: string,
  scripts: string,
  launch: () => Promise<Browser>,
  canReclaim: (id: string) => boolean,
  pressured: () => Promise<boolean>,
) => {
  let browser: Promise<Browser> | undefined;
  let stopping: Promise<void> | undefined;
  const entries = new Map<string, Entry>();
  const protectedOrigins = new Set<string>();
  const allowed = (address: URL) => !protectedOrigins.has(address.origin);

  const stopWhenIdle = async () => {
    if (
      [...entries.values()].some(
        (entry) => entry.ready && (entry.closing || !entry.cancel.signal.aborted),
      )
    )
      return;
    const current = browser;
    if (!current) return stopping;
    browser = undefined;
    const stop = current.then(
      (instance) => instance.close(),
      () => {},
    );
    stopping = stop;
    try {
      await stop;
    } finally {
      if (stopping === stop) stopping = undefined;
    }
  };

  const getBrowser = () => {
    if (!browser) {
      const starting = Promise.resolve(stopping).then(launch);
      browser = starting;
      void starting.then(
        (instance) => {
          instance.once("disconnected", () => {
            if (browser === starting) browser = undefined;
            for (const entry of entries.values()) {
              if (entry.pages?.context.browser() !== instance || entry.closing) continue;
              entry.cancel.abort(new Error("Headless Chromium disconnected"));
              entry.state = {
                ...entry.state,
                status: "error",
                error: "disconnected",
                closesAt: undefined,
              };
              if (entry.timer) clearTimeout(entry.timer);
              entry.timer = undefined;
            }
          });
        },
        () => {
          if (browser === starting) browser = undefined;
        },
      );
    }
    return browser;
  };

  const stopTimer = (entry: Entry) => {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.state.closesAt = undefined;
  };

  const closeSession = (id: string, logout = false, abort = true): Promise<void> => {
    const entry = entries.get(id);
    const profile = browserProfileFile(data, id);
    if (!entry) return logout ? rm(profile, { force: true }) : Promise.resolve();
    if (logout) entry.discard = true;
    if (entry.closing)
      return entry.closing.then(() => (logout ? rm(profile, { force: true }) : undefined));
    stopTimer(entry);
    const usable = !entry.cancel.signal.aborted;
    if (abort) entry.cancel.abort(new Error("Headless browser session closed"));
    entry.state.status = logout ? "logout" : "closing";
    entry.closing = Promise.resolve()
      .then(async () => {
        const pages = await entry.ready?.catch(() => undefined);
        try {
          if (pages) {
            try {
              if (usable && !entry.discard && pages.context.browser()?.isConnected()) {
                const state = await pages.context.storageState({ indexedDB: true });
                if (!entry.discard) await writeBrowserFile(profile, state);
              }
            } finally {
              await pages.context.close();
            }
          }
        } finally {
          if (entry.discard) await rm(profile, { force: true });
        }
      })
      .then(
        async () => {
          entries.delete(id);
          await stopWhenIdle();
        },
        async (error: unknown) => {
          entry.state = { ...entry.state, status: "error", error: "cleanup" };
          entry.pages = undefined;
          entry.ready = undefined;
          entry.closing = undefined;
          await stopWhenIdle();
          throw error;
        },
      );
    return entry.closing;
  };

  const stopMemoryWatch = watchBrowserMemory(
    () =>
      [...entries.values()]
        .filter(
          ({ state }) =>
            state.status === "idle" && state.closesAt !== undefined && canReclaim(state.id),
        )
        .sort((a, b) => a.state.closesAt! - b.state.closesAt!)[0]?.state.id,
    closeSession,
    pressured,
  );

  const startTimer = (entry: Entry) => {
    if (entry.closing || entry.timer) return;
    if (entry.state.status !== "error") entry.state.status = "idle";
    entry.state.closesAt = Date.now() + idleMs;
    entry.timer = setTimeout(() => void closeSession(entry.state.id).catch(() => {}), idleMs);
    entry.timer.unref();
  };

  const startPages = (entry: Entry) => {
    entry.state.status = "starting";
    entry.ready = Promise.resolve()
      .then(async () => {
        const profile = (await readBrowserFile(browserProfileFile(data, entry.state.id))) as
          | Awaited<ReturnType<BrowserContext["storageState"]>>
          | undefined;
        entry.cancel.signal.throwIfAborted();
        const instance = await getBrowser();
        entry.cancel.signal.throwIfAborted();
        const context = await instance.newContext({
          acceptDownloads: false,
          storageState: profile,
          serviceWorkers: "block",
        });
        try {
          await context.route("**/*", (route) => {
            const address = website(route.request().url());
            return address && !allowed(address) ? route.abort() : route.continue();
          });
          entry.cancel.signal.throwIfAborted();
        } catch (error) {
          await context.close();
          throw error;
        }
        const pages = new HeadlessPages(context, scripts, allowed);
        entry.pages = pages;
        entry.state.status = "running";
        return pages;
      })
      .catch((error: unknown) => {
        if (!entry.closing) {
          entry.state = { ...entry.state, status: "error", error: "launch" };
          entry.cancel.abort(error);
          void stopWhenIdle().catch(() => {});
        }
        throw error;
      });
    return entry.ready;
  };

  return {
    entries,
    allowed,
    stopTimer,
    startTimer,
    startPages,
    closeSession,
    closeEmptySession: (id: string) => closeSession(id, false, false),
    protect(address: string) {
      protectedOrigins.add(new URL(address).origin);
    },
    async shutdown() {
      stopMemoryWatch();
      await Promise.allSettled([...entries.keys()].map((id) => closeSession(id)));
      await stopWhenIdle();
    },
  };
};

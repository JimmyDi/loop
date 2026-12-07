import type { BrowserHost, BrowserTransport } from "@loop/web-ui";
import type { ChromiumInstance } from "./chromium-guard";

import { browserSettingsFile, readBrowserSettings, writeBrowserFile } from "./browser-storage";
import { browserMemoryPressure } from "./browser-memory-pressure";
import { createHeadlessControl } from "./headless-control";
import {
  type BrowserTask,
  selectWebView,
  updateWebViewAvailability,
  validateHeadlessFallback,
} from "./headless-routing";
import { createHeadlessSessions } from "./headless-sessions";

type Task = BrowserTask & {
  workspaceId: string | null;
  closed?: boolean;
  prompt?: string;
  promptMessageIndex?: number;
};

export const createHeadlessBrowser = async ({
  data,
  scripts,
  desktop,
  launch,
  pressured = browserMemoryPressure,
}: {
  data: string;
  scripts: string;
  desktop: BrowserTransport;
  launch: (reason: string) => Promise<ChromiumInstance>;
  pressured?: () => Promise<boolean>;
}): Promise<BrowserHost & { protect(address: string): void }> => {
  let settings = await readBrowserSettings(data);
  let saving = Promise.resolve();
  let shutdown = false;
  const tasks = new Map<string, Task>();
  const sessions = createHeadlessSessions(data, scripts, launch, (id) => !tasks.has(id), pressured);
  const { entries, stopTimer, startTimer, startPages, allowed } = sessions;
  const control = createHeadlessControl((id, active) => {
    const entry = entries.get(id);
    if (!entry || entry.closing) return;
    if (active) {
      stopTimer(entry);
      entry.automation?.abort(
        new Error("The user took control of the browser. Read the page again."),
      );
      entry.automation = new AbortController();
      entry.state.status = "takeover";
    } else if (tasks.get(id)?.usingHeadless) {
      entry.state.status = "running";
    } else {
      startTimer(entry);
    }
  });
  const closeSession = (id: string, logout?: boolean) => {
    const task = tasks.get(id);
    if (task?.usingHeadless) task.closed = true;
    const closing = sessions.closeSession(id, logout);
    void control.release(id);
    return closing;
  };

  return {
    protect: sessions.protect,
    configure(next) {
      const work = saving.then(async () => {
        await writeBrowserFile(browserSettingsFile(data), next);
        settings = next;
      });
      saving = work.catch(() => {});
      return work;
    },
    taskStarted(id, workspaceId, prompt, promptMessageIndex) {
      const task = tasks.get(id);
      if (!task)
        tasks.set(id, { settings, workspaceId, prompt: prompt?.trim(), promptMessageIndex });
      else if (prompt !== undefined) {
        task.prompt = prompt.trim();
        task.promptMessageIndex = promptMessageIndex;
      }
    },
    taskSettled(id) {
      tasks.delete(id);
      const entry = entries.get(id);
      if (entry && !control.active(id)) {
        if (entry.ready || entry.state.status === "error") startTimer(entry);
        else if (!entry.closing) entries.delete(id);
      }
    },
    async select(request, signal) {
      const id = request.sessionId;
      const task = tasks.get(id) ?? { settings, workspaceId: null };
      tasks.set(id, task);
      const assertOpen = () => {
        if (shutdown || task.closed) throw new Error("Headless browser session closed");
      };
      assertOpen();
      const availability = updateWebViewAvailability(request, task, signal, desktop, allowed);
      if (availability) await availability;
      signal.throwIfAborted();
      assertOpen();
      const webView = selectWebView(task, desktop);
      if (webView) return webView;
      validateHeadlessFallback(request, task);
      task.usingHeadless = true;
      await control.wait(id, signal);
      signal.throwIfAborted();
      assertOpen();
      let entry = entries.get(id);
      if (entry?.closing) throw new Error("Headless browser session is closing");
      if (
        entry?.cancel.signal.aborted &&
        entry.state.status === "error" &&
        request.operation === "open"
      ) {
        await sessions.closeSession(id);
        signal.throwIfAborted();
        assertOpen();
        entry = undefined;
      }
      if (!entry) {
        entry = {
          state: {
            id,
            workspaceId: task.workspaceId,
            tabs: 0,
            status: "starting",
            reason: task.reason,
          },
          cancel: new AbortController(),
        };
        entries.set(id, entry);
      }
      const selected = entry;
      selected.cancel.signal.throwIfAborted();
      selected.state.prompt = task.prompt || undefined;
      selected.state.promptMessageIndex = task.promptMessageIndex;
      stopTimer(selected);
      if (selected.pages) selected.state.status = "running";
      const automation = (selected.automation ??= new AbortController());
      const execute: BrowserTransport = async (operation, actionSignal) => {
        actionSignal.throwIfAborted();
        if (operation.operation === "list" && !selected.ready) return { tabs: [] };
        if (operation.operation !== "open" && !selected.ready)
          throw new Error("Open a browser tab in this chat first");
        const pages = await (selected.ready ?? startPages(selected));
        actionSignal.throwIfAborted();
        if (control.active(id)) throw new Error("The user is controlling the browser");
        sessions.touch();
        selected.executing = true;
        const result = await pages
          .execute(operation, actionSignal)
          .catch(async (error: unknown) => {
            if (operation.operation === "open" && !pages.size)
              await sessions.closeEmptySession(id).catch(() => {});
            throw error;
          })
          .finally(() => {
            selected.executing = false;
          });
        if (operation.operation === "open") task.established = true;
        if (operation.operation === "close" && !pages.size) await sessions.closeSession(id);
        return result;
      };
      return {
        execute,
        signal: AbortSignal.any([selected.cancel.signal, automation.signal]),
        resumeAddress: task.reason && !task.established ? task.address : undefined,
      };
    },
    snapshot() {
      return {
        settings,
        sessions: [...entries.values()].map((entry) => ({
          ...entry.state,
          tabs: entry.pages?.size ?? 0,
          tabDetails: entry.pages?.tabDetails() ?? [],
        })),
      };
    },
    closeSession,
    async control(id, command) {
      const entry = entries.get(id);
      if (
        command.action !== "end" &&
        (entry?.closing || entry?.executing || entry?.cancel.signal.aborted)
      )
        throw new Error("The browser is busy or unavailable");
      const result = await control.handle(
        id,
        (tabId) => entry?.pages?.controlledPage(tabId),
        command,
      );
      sessions.touch();
      return result;
    },
    async shutdown() {
      shutdown = true;
      await Promise.allSettled([...entries.keys()].map((id) => closeSession(id)));
      await sessions.shutdown();
      await saving;
    },
  };
};

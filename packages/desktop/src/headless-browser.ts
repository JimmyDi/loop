import { setTimeout as delay } from "node:timers/promises";
import type {
  BrowserHost,
  BrowserSettings,
  BrowserSwitchReason,
  BrowserTransport,
} from "@loop/web-ui";
import type { ChromiumInstance } from "./chromium-guard";

import { browserSettingsFile, readBrowserSettings, writeBrowserFile } from "./browser-storage";
import { browserMemoryPressure } from "./browser-memory-pressure";
import { createHeadlessControl } from "./headless-control";
import { website } from "./headless-page";
import { createHeadlessSessions } from "./headless-sessions";

const unconfirmedDesktopReply = new Set([
  "Browser operation was interrupted",
  "Browser operation timed out",
  "Browser pointer action timed out",
  "Desktop browser did not respond",
  "The browser tab request timed out",
  "The desktop browser did not reply to the open request",
  "The desktop browser open response was interrupted",
  "The browser tab did not become visible or finish opening the address",
]);
const desktopWrite = (operation: Parameters<BrowserTransport>[0]["operation"]) =>
  ![
    "availability",
    "inspect",
    "describe",
    "list",
    "snapshot",
    "screenshot",
    "find",
    "query",
    "fileSelection",
  ].includes(operation);

type Task = {
  settings: BrowserSettings;
  requireWebView?: true;
  workspaceId: string | null;
  prompt?: string;
  promptMessageIndex?: number;
  reason?: BrowserSwitchReason;
  address?: string;
  closed?: boolean;
  usingHeadless?: boolean;
  unconfirmed?: boolean;
  draft?: boolean;
  established?: boolean;
};

type Availability = { address?: string; reason?: BrowserSwitchReason };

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

  const probe = async (sessionId: string, signal: AbortSignal): Promise<Availability> => {
    const reply = await desktop({ operation: "availability", sessionId, timeoutMs: 2_000 }, signal);
    if (!reply || typeof reply !== "object") return {};
    const reason =
      "reason" in reply &&
      (reply.reason === "locked" || reply.reason === "hidden" || reply.reason === "unavailable")
        ? reply.reason
        : undefined;
    const address =
      "address" in reply && typeof reply.address === "string" ? website(reply.address) : undefined;
    return { reason, address: address && allowed(address) ? address.href : undefined };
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
      let task = tasks.get(id);
      if (!task) {
        task = { settings, workspaceId: null };
        tasks.set(id, task);
      }
      if (shutdown || task.closed) throw new Error("Headless browser session closed");
      if (request.requireWebView) {
        if (task.usingHeadless)
          throw new Error("This run already uses Chromium. Start a new run with requireWebView.");
        task.requireWebView = true;
      }
      if (
        task.requireWebView ||
        (task.settings.mode === "webview" && task.settings.autoSwitch && !task.reason)
      ) {
        let availability = await probe(id, signal);
        if (availability.reason === "unavailable" || availability.reason === "hidden") {
          await delay(1_500, undefined, { signal });
          availability = await probe(id, signal);
        }
        if (availability.address && task.address && availability.address !== task.address)
          task.draft = false;
        if (task.requireWebView && availability.reason)
          throw new Error("Built-in browser unavailable (" + availability.reason + ").");
        task.reason = availability.reason;
        task.address = availability.address ?? task.address;
      }
      signal.throwIfAborted();
      if (task.closed) throw new Error("Headless browser session closed");
      if (task.requireWebView || (task.settings.mode === "webview" && !task.reason)) {
        return {
          execute: async (operation, actionSignal) => {
            try {
              const result = await desktop(operation, actionSignal);
              if (
                ["fill", "typeText", "setFiles", "dropFiles", "chooseFiles"].includes(
                  operation.operation,
                )
              )
                task.draft = true;
              return result;
            } catch (error) {
              if (
                desktopWrite(operation.operation) &&
                error instanceof Error &&
                unconfirmedDesktopReply.has(error.message)
              )
                task.unconfirmed = true;
              throw error;
            }
          },
        };
      }
      if (task.unconfirmed && desktopWrite(request.operation))
        throw new Error(
          "The previous WebView action may have taken effect. Verify the result before continuing in a new task.",
        );
      if (task.reason && task.draft)
        throw new Error(
          "The WebView may contain unsaved form edits. Return to the original page and verify them before continuing in a new task.",
        );
      if (
        task.reason &&
        !task.address &&
        !task.established &&
        request.operation !== "open" &&
        request.operation !== "list"
      )
        throw new Error(
          "The original WebView address is unavailable. Open the intended site in headless Chromium first.",
        );
      task.usingHeadless = true;
      await control.wait(id, signal);
      signal.throwIfAborted();
      if (task.closed) throw new Error("Headless browser session closed");
      let entry = entries.get(id);
      if (entry?.closing) throw new Error("Headless browser session is closing");
      if (
        entry?.cancel.signal.aborted &&
        entry.state.status === "error" &&
        request.operation === "open"
      ) {
        await sessions.closeSession(id);
        signal.throwIfAborted();
        if (task.closed || shutdown) throw new Error("Headless browser session closed");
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

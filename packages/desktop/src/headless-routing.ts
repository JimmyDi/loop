import { setTimeout as delay } from "node:timers/promises";
import type {
  BrowserHost,
  BrowserSettings,
  BrowserSwitchReason,
  BrowserTransport,
} from "@loop/web-ui";

import { website } from "./headless-page";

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

export type BrowserTask = {
  settings: BrowserSettings;
  requireWebView?: true;
  reason?: BrowserSwitchReason;
  address?: string;
  usingHeadless?: boolean;
  usingSandbox?: boolean;
  unconfirmed?: boolean;
  draft?: boolean;
  established?: boolean;
};

type Availability = { address?: string; reason?: BrowserSwitchReason };

const probe = async (
  desktop: BrowserTransport,
  allowed: (address: URL) => boolean,
  sessionId: string,
  signal: AbortSignal,
): Promise<Availability> => {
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

type Request = Parameters<BrowserHost["select"]>[0];
type Selection = Awaited<ReturnType<BrowserHost["select"]>>;

export const updateWebViewAvailability = (
  request: Request,
  task: BrowserTask,
  signal: AbortSignal,
  desktop: BrowserTransport,
  allowed: (address: URL) => boolean,
): Promise<void> | undefined => {
  if (request.requireWebView) {
    if (task.usingSandbox)
      throw new Error(
        "This run already uses Sandbox Desktop. Start a new run with requireWebView.",
      );
    if (task.usingHeadless)
      throw new Error("This run already uses Chromium. Start a new run with requireWebView.");
    task.requireWebView = true;
  }
  if (
    !task.requireWebView &&
    (task.settings.mode !== "webview" || !task.settings.autoSwitch || task.reason)
  )
    return;
  return refreshAvailability(request.sessionId, task, signal, desktop, allowed);
};

const refreshAvailability = async (
  sessionId: string,
  task: BrowserTask,
  signal: AbortSignal,
  desktop: BrowserTransport,
  allowed: (address: URL) => boolean,
) => {
  let availability = await probe(desktop, allowed, sessionId, signal);
  if (availability.reason === "unavailable" || availability.reason === "hidden") {
    await delay(1_500, undefined, { signal });
    availability = await probe(desktop, allowed, sessionId, signal);
  }
  if (availability.address && task.address && availability.address !== task.address)
    task.draft = false;
  if (task.requireWebView && availability.reason)
    throw new Error("Built-in browser unavailable (" + availability.reason + ").");
  task.reason = availability.reason;
  task.address = availability.address ?? task.address;
};

export const selectWebView = (
  task: BrowserTask,
  desktop: BrowserTransport,
): Selection | undefined => {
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
};

export const validateHeadlessFallback = (request: Request, task: BrowserTask) => {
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
};

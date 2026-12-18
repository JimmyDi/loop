import type { PermissionTool } from "@loop/coding-agent";

import type { BrowserHost } from "./browser-host";
import type { BrowserTransport } from "./browser-transport";
import { tabList } from "./browser-page-schemas";
import { visualBrowserAction } from "./browser-visual";

export const browserKeyboard = (
  key?: string,
  code?: string,
  modifiers?: string[],
  holdMs?: number,
) =>
  key && { key, ...(code && { code }), ...(modifiers && { modifiers }), ...(holdMs && { holdMs }) };

export const prepareBrowserAction = async (
  select: BrowserHost["select"] | undefined,
  desktop: BrowserTransport,
  request: Parameters<BrowserHost["select"]>[0],
  outerSignal: AbortSignal,
  approval: NonNullable<Parameters<PermissionTool["execute"]>[2]>,
  planning: boolean,
) => {
  const { operation, sessionId } = request;
  const selection = await select?.(request, outerSignal);
  const transport = selection?.execute ?? desktop;
  const signal = selection?.signal ? AbortSignal.any([outerSignal, selection.signal]) : outerSignal;
  signal.throwIfAborted();
  if (selection?.resumeAddress && operation !== "open" && operation !== "list") {
    if (operation !== "snapshot" && operation !== "find" && operation !== "query")
      throw new Error("Switched to headless Chromium. Take a fresh snapshot before interacting.");
    if (planning) throw new Error("Open the page in Execute mode to resume it in Chromium.");
    const address = selection.resumeAddress;
    const origin = new URL(address).origin;
    const decision = await approval.request(
      { kind: "browser-use", origin, action: "open", arguments: { url: address } },
      "Resume page in headless Chromium · " + origin,
      signal,
      { timeoutMs: 120_000 },
    );
    if (decision.outcome !== "allowed-once") throw new Error("Browser operation was not approved");
    signal.throwIfAborted();
    await transport({ sessionId, operation: "open", url: address }, signal);
  }
  return {
    transport: operation === "clickAt" ? visualBrowserAction(transport) : transport,
    signal,
  };
};

export const findBrowserTab = async (
  transport: BrowserTransport,
  sessionId: string,
  tabId: string | undefined,
  signal: AbortSignal,
) => {
  if (!tabId) return;
  const result = await transport({ sessionId, operation: "list" }, signal);
  const tab = tabList.parse(result).tabs.find((entry) => entry.id === tabId);
  if (!tab) throw new Error("This browser tab is no longer available in the active chat");
  return tab;
};

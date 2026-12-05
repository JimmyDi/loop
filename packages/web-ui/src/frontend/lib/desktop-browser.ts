import type { MouseEvent } from "react";
import type { ArtifactRef } from "../../shared/artifacts";

export type WorkspaceTabContent =
  | { kind: "plan"; planId: string }
  | { kind: "browser"; url: string }
  | { kind: "artifact"; ref: ArtifactRef };

type Bounds = { x: number; y: number; width: number; height: number };
export type BrowserRequest =
  | { action: "show"; url: string; bounds: Bounds; session?: string }
  | { action: "openExternal"; url: string }
  | { action: "hide" | "close" | "back" | "forward" | "reload" | "location" | "title" };

const bridge = () => {
  const desktop = globalThis.window as
    | (Window & {
        __LOOP_DESKTOP_BROWSER__?: boolean;
        __TAURI_INTERNALS__?: {
          invoke(command: string, args: object): Promise<string | null>;
        };
      })
    | undefined;
  return desktop?.__LOOP_DESKTOP_BROWSER__ ? desktop.__TAURI_INTERNALS__ : undefined;
};

export const hasDesktopBrowser = () => Boolean(bridge());

const browserUrl = (value: string) => {
  const url = URL.parse(value);
  if (
    url &&
    ["http:", "https:"].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    url.origin !== window.location.origin
  )
    return url;
};

const maxHiddenViews = 5;
const live = new Set<string>();
const hidden = new Set<string>();
const evictedLocations = new Map<string, string>();

// Keep visibility changes and eviction ordered across tabs and React mounts.
let pending: Promise<unknown> = Promise.resolve();

export const browserTab = (id: string, request: BrowserRequest) => {
  const native = bridge();
  if (!native) return Promise.reject(new Error("Desktop browser unavailable"));
  const invoke = (tabId: string, request: BrowserRequest) =>
    native.invoke("browser_tab", { id: tabId, request });
  const result = pending.then(async () => {
    if (request.action === "show") {
      const url = evictedLocations.get(id) ?? request.url;
      const value = await invoke(id, { ...request, url });
      live.add(id);
      hidden.delete(id);
      evictedLocations.delete(id);
      return value;
    }
    if (request.action === "close") {
      if (live.has(id)) await invoke(id, request);
      live.delete(id);
      hidden.delete(id);
      evictedLocations.delete(id);
      return null;
    }
    if (request.action === "location" && !live.has(id)) return evictedLocations.get(id) ?? null;
    if (request.action !== "hide") return invoke(id, request);
    if (live.has(id) && !hidden.has(id)) {
      await invoke(id, request);
      hidden.add(id);
    }
    for (const oldest of hidden) {
      if (hidden.size <= maxHiddenViews) break;
      const location = await invoke(oldest, { action: "location" }).catch(() => null);
      try {
        await invoke(oldest, { action: "close" });
        live.delete(oldest);
        hidden.delete(oldest);
        if (location && browserUrl(location)) evictedLocations.set(oldest, location);
      } catch {
        // Retry on a subsequent hide if a native view could not be released.
      }
    }
    return null;
  });
  pending = result.catch(() => {});
  return result;
};

export const browserLink = (event: MouseEvent<HTMLElement>) => {
  if (
    !bridge() ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const target = event.target as Element;
  const anchor = target.closest?.<HTMLAnchorElement>('a[href][target="_blank"]');
  if (!anchor || anchor.hasAttribute("download") || !anchor.closest(".markdown-text")) return;
  const url = browserUrl(anchor.href);
  if (!url) return;
  event.preventDefault();
  return url;
};

export const listenForBrowserOpen = (
  sessionId: string,
  open: (id: string, url: URL, newTab: boolean) => string,
) => {
  if (!bridge()) return;
  const receive = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (
      !detail ||
      typeof detail !== "object" ||
      !("sessionId" in detail) ||
      detail.sessionId !== sessionId
    )
      return;
    Object.assign(detail, { handled: true });
    if (
      !("id" in detail) ||
      typeof detail.id !== "string" ||
      !("url" in detail) ||
      typeof detail.url !== "string"
    )
      return;
    const url = browserUrl(detail.url);
    if (!url) return;
    const newTab = "newTab" in detail && detail.newTab === true;
    Object.assign(detail, { selectedId: open(detail.id, url, newTab) });
    event.preventDefault();
  };
  window.addEventListener("loop:browser-open", receive);
  return () => window.removeEventListener("loop:browser-open", receive);
};

export const listenForBrowserTabs = (
  sessionId: string,
  handle: (action: "list" | "select" | "close", id?: string, url?: string) => unknown,
) => {
  if (!bridge()) return;
  const receive = (event: Event) => {
    const request = (event as CustomEvent).detail;
    if (request?.sessionId !== sessionId) return;
    const { action, id, url } = request;
    if (
      action === "list" ||
      ((action === "select" || action === "close") &&
        typeof id === "string" &&
        typeof url === "string")
    )
      request.result = handle(action, id, url);
  };
  window.addEventListener("loop:browser-tabs", receive);
  return () => window.removeEventListener("loop:browser-tabs", receive);
};

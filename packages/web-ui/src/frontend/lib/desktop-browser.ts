import type { MouseEvent } from "react";

export type WorkspaceTabContent =
  | { kind: "plan"; planId: string }
  | { kind: "browser"; url: string };

type Bounds = { x: number; y: number; width: number; height: number };
export type BrowserRequest =
  | { action: "show"; url: string; bounds: Bounds }
  | { action: "openExternal"; url: string }
  | { action: "hide" | "close" | "back" | "forward" | "reload" | "location" };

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

export const browserTab = (id: string, request: BrowserRequest) => {
  const native = bridge();
  return native
    ? native.invoke("browser_tab", { id, request })
    : Promise.reject(new Error("Desktop browser unavailable"));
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
  const url = URL.parse(anchor.href);
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.origin === window.location.origin
  )
    return;
  event.preventDefault();
  return url;
};

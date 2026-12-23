import { Window } from "happy-dom";
import type { MouseEvent } from "react";
import { expect, test, vi } from "vitest";

import { browserLink, browserTab, listenForBrowserOpen } from "./desktop-browser";
import type { BrowserRequest } from "./desktop-browser";

test("plain desktop chat clicks open HTTP links, while modified and Web clicks use the anchor", () => {
  const window = new Window({ url: "http://127.0.0.1:8080" });
  const previous = globalThis.window;
  Object.assign(globalThis, { window });
  window.document.body.innerHTML =
    '<div class="markdown-text"><a target="_blank"><span>App</span></a></div>';
  const target = window.document.querySelector("span")!;
  const anchor = window.document.querySelector("a")!;
  const click = (href: string, options: Partial<MouseEvent<HTMLElement>> = {}) => {
    anchor.href = href;
    const event = { target, button: 0, preventDefault: vi.fn(), ...options };
    return {
      url: browserLink(event as unknown as MouseEvent<HTMLElement>),
      prevent: event.preventDefault,
    };
  };
  try {
    expect(click("https://example.com").url).toBeUndefined();
    Object.assign(window, {
      __LOOP_DESKTOP_BROWSER__: true,
      __TAURI_INTERNALS__: { invoke: vi.fn() },
    });
    const embedded = click("http://localhost:3000/settings");
    expect(embedded.url?.href).toBe("http://localhost:3000/settings");
    expect(embedded.prevent).toHaveBeenCalledOnce();
    const modified = click("https://example.com", { metaKey: true });
    expect(modified.url).toBeUndefined();
    expect(modified.prevent).not.toHaveBeenCalled();
    expect(click("http://127.0.0.1:8080/").url).toBeUndefined();
    expect(click("https://user:password@example.com").url).toBeUndefined();
    expect(click("javascript:alert(1)").url).toBeUndefined();
  } finally {
    Object.assign(globalThis, { window: previous });
    void window.happyDOM.close();
  }
});

test("acknowledges agent navigation only in the owning Desktop chat", async () => {
  const window = new Window({ url: "http://127.0.0.1:8080" });
  const previous = globalThis.window;
  Object.assign(globalThis, { window });
  const open = vi.fn(() => "existing-tab");
  const send = (sessionId: string, url: string, newTab = false) => {
    const detail = { sessionId, id: "tab", url, newTab, selectedId: undefined, handled: false };
    const accepted = !window.dispatchEvent(
      new window.CustomEvent("loop:browser-open", {
        cancelable: true,
        detail,
      }),
    );
    return { accepted, selectedId: detail.selectedId, handled: detail.handled };
  };
  try {
    expect(listenForBrowserOpen("chat", open)).toBeUndefined();
    Object.assign(window, {
      __LOOP_DESKTOP_BROWSER__: true,
      __TAURI_INTERNALS__: { invoke: vi.fn() },
    });
    const detach = listenForBrowserOpen("chat", open);
    expect(send("other", "https://example.com/")).toMatchObject({
      accepted: false,
      handled: false,
    });
    expect(send("chat", window.location.href)).toMatchObject({ accepted: false, handled: true });
    expect(send("chat", "https://example.com/")).toEqual({
      accepted: true,
      handled: true,
      selectedId: "existing-tab",
    });
    expect(open).toHaveBeenCalledExactlyOnceWith("tab", new URL("https://example.com/"), false);
    send("chat", "https://example.com/", true);
    expect(open).toHaveBeenLastCalledWith("tab", new URL("https://example.com/"), true);
    detach?.();
    expect(send("chat", "https://example.com/").accepted).toBe(false);
  } finally {
    Object.assign(globalThis, { window: previous });
    await window.happyDOM.close();
  }
});

test("releases only the oldest hidden view and restores its last address on selection", async () => {
  const window = new Window({ url: "http://127.0.0.1:8080" });
  const previous = globalThis.window;
  const initialUrl = "https://example.com/";
  const lastUrl = "https://example.com/settings";
  const invoke = vi.fn(async (_command: string, { request }: { request: BrowserRequest }) =>
    request.action === "location" ? lastUrl : null,
  );
  const ids = Array.from({ length: 7 }, (_, index) => "retention-" + index);
  const show = {
    action: "show",
    url: initialUrl,
    bounds: { x: 0, y: 0, width: 100, height: 100 },
  } as const;
  Object.assign(globalThis, { window });
  Object.assign(window, { __LOOP_DESKTOP_BROWSER__: true, __TAURI_INTERNALS__: { invoke } });
  const closed = () =>
    invoke.mock.calls.flatMap(([, args]) => (args.request.action === "close" ? [args] : []));
  try {
    for (const id of ids.slice(0, 5)) {
      await browserTab(id, show);
      await browserTab(id, { action: "hide" });
    }
    await browserTab(ids[0]!, show);
    await browserTab(ids[0]!, { action: "hide" });
    await browserTab(ids[5]!, show);
    await browserTab(ids[6]!, show);
    expect(closed()).toEqual([]);
    await browserTab(ids[5]!, { action: "hide" });
    expect(closed()).toEqual([{ id: ids[1], request: { action: "close" } }]);
    await browserTab(ids[1]!, show);
    expect(invoke).toHaveBeenLastCalledWith("browser_tab", {
      id: ids[1],
      request: { ...show, url: lastUrl },
    });
  } finally {
    await Promise.all(ids.map((id) => browserTab(id, { action: "close" })));
    Object.assign(globalThis, { window: previous });
    await window.happyDOM.close();
  }
});

test("a slow status read cannot block a new native tab", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  const read = Promise.withResolvers<string | null>();
  const invoke = vi.fn(async (_command: string, { request }: { request: BrowserRequest }) =>
    request.action === "status" ? read.promise : null,
  );
  Object.assign(window, { __LOOP_DESKTOP_BROWSER__: true, __TAURI_INTERNALS__: { invoke } });
  const show = {
    action: "show",
    url: "https://example.com/",
    bounds: { x: 0, y: 0, width: 400, height: 300 },
  } as const;
  try {
    await browserTab("old", show);
    const status = browserTab("old", { action: "status" });
    const hide = browserTab("old", { action: "hide" });
    const opened = browserTab("new", show);
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("browser_tab", { id: "new", request: show }),
    );
    read.resolve(null);
    await Promise.all([status, hide, opened]);
  } finally {
    read.resolve(null);
    await Promise.all([
      browserTab("old", { action: "close" }),
      browserTab("new", { action: "close" }),
    ]);
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

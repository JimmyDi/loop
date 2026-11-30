import { Window } from "happy-dom";
import type { MouseEvent } from "react";
import { expect, test, vi } from "vitest";

import { browserLink } from "./desktop-browser";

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

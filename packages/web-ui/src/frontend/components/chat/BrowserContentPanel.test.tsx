import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import type { BrowserRequest } from "../../lib/desktop-browser";
import { i18n } from "../../i18n/setup";
import { BrowserContentPanel } from "./BrowserContentPanel";

test("positions the native tab, hides it for other panels and closes it on removal", async () => {
  const window = new Window({ url: "http://127.0.0.1:8080" });
  const invoke = vi.fn(
    async (_command: string, _args: { id: string; request: BrowserRequest }) => null,
  );
  Object.assign(window, { __LOOP_DESKTOP_BROWSER__: true, __TAURI_INTERNALS__: { invoke } });
  const globals = {
    window,
    document: window.document,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  };
  const previous = Object.fromEntries(
    Object.keys(globals).map((key) => [key, Reflect.get(globalThis, key)]),
  );
  Object.assign(globalThis, globals);
  let width = 400;
  const bounds = vi.spyOn(window.HTMLElement.prototype, "getBoundingClientRect");
  bounds.mockImplementation(() => new window.DOMRect(200, 80, width, 400));
  const { render, fireEvent, cleanup, waitFor } = await import("@testing-library/react/pure");
  const language = i18n.language;
  const id = "test-tab";
  const url = "https://example.com/";
  const called = (request: BrowserRequest) =>
    expect(invoke).toHaveBeenCalledWith("browser_tab", { id, request });
  const show = () =>
    ({ action: "show", url, bounds: { x: 200, y: 80, width, height: 400 } }) as const;
  try {
    await i18n.changeLanguage("en");
    const view = render(<BrowserContentPanel id={id} url={url} visible />);
    await waitFor(() => called(show()));
    fireEvent.click(view.getByRole("button", { name: "Reload" }));
    await waitFor(() => called({ action: "reload" }));
    width = 320;
    await waitFor(() => called(show()));
    view.rerender(<BrowserContentPanel id={id} url={url} visible={false} />);
    await waitFor(() => called({ action: "hide" }));
    view.unmount();
    await waitFor(() => called({ action: "close" }));
  } finally {
    cleanup();
    bounds.mockRestore();
    await i18n.changeLanguage(language);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

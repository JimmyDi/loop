import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { PanelSearch } from "./PanelSearch";

const setup = async (desktop: boolean) => {
  const window = new Window({ url: "https://loop.example" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const external = vi.fn();
  const onOpen = vi.fn();
  Object.assign(window, {
    open: external,
    __LOOP_DESKTOP_BROWSER__: desktop,
    __TAURI_INTERNALS__: { invoke: vi.fn() },
  });
  const get = vi.fn(async () =>
    Response.json({ paths: ["src/main.ts", "test/main.ts"], total: 2, truncated: false }),
  );
  vi.stubGlobal("fetch", get);
  const { render, cleanup, fireEvent } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const panel = (visible: boolean) => (
    <QueryClientProvider client={client}>
      <PanelSearch sessionId="project" visible={visible} onOpen={onOpen} />
    </QueryClientProvider>
  );
  const ui = render(panel(false));
  const input = ui.getByRole("combobox") as HTMLInputElement;
  expect(window.document.activeElement).not.toBe(input);
  ui.rerender(panel(true));
  expect(window.document.activeElement).toBe(input);
  return {
    ui,
    input,
    get,
    onOpen,
    external,
    fireEvent,
    type: (value: string) => fireEvent.change(input, { target: { value } }),
    key: (key: string) => fireEvent.keyDown(input, { key }),
    close: async () => {
      cleanup();
      client.clear();
      vi.unstubAllGlobals();
      await window.happyDOM.close();
    },
  };
};

test("Desktop submits Google queries only on confirmation and opens web addresses in the panel", async () => {
  const { input, type, key, onOpen, external, fireEvent, close } = await setup(true);
  try {
    type("   ");
    key("Enter");
    type("  中文 C++ & #  ");
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onOpen).not.toHaveBeenCalled();
    key("Enter");
    expect(onOpen).toHaveBeenCalledWith({
      id: expect.any(String),
      title: "www.google.com",
      content: {
        kind: "browser",
        url: "https://www.google.com/search?q=%E4%B8%AD%E6%96%87+C%2B%2B+%26+%23",
      },
    });
    for (const [value, url] of [
      [" example.org/docs?a=1#x ", "https://example.org/docs?a=1#x"],
      ["localhost:5173", "http://localhost:5173/"],
      ["http://example.org/a b", "http://example.org/a%20b"],
    ]) {
      type(value);
      key("Enter");
      expect(onOpen).toHaveBeenLastCalledWith(
        expect.objectContaining({ content: { kind: "browser", url } }),
      );
    }
    expect(external).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

test("Web only opens valid destinations in an isolated tab and leaves file choices local", async () => {
  const { ui, input, type, key, get, onOpen, external, fireEvent, close } = await setup(false);
  try {
    for (const value of [
      "file:///sample",
      "javascript:void(0)",
      "https://user@example.org",
      "https://loop.example",
      "https://",
    ]) {
      type(value);
      key("Enter");
      expect(ui.getByRole("alert")).toBeTruthy();
    }
    type("main");
    await ui.findByRole("option", { name: "src/main.ts" });
    expect(external).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledWith(
      "/api/sessions/project/project-files/search?q=main",
      expect.anything(),
    );
    key("ArrowDown");
    expect(ui.getByRole("option", { selected: true }).textContent).toContain("src/main.ts");
    key("Enter");
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "main.ts",
        content: expect.objectContaining({ path: "src/main.ts" }),
      }),
    );
    expect(external).not.toHaveBeenCalled();
    type("other");
    key("Escape");
    expect(input.value).toBe("");
    expect(ui.queryByRole("listbox")).toBeNull();
    type("web query");
    fireEvent.click(ui.getByRole("option", { name: /Search Google/ }));
    expect(external).toHaveBeenCalledWith(
      "https://www.google.com/search?q=web+query",
      "_blank",
      "noopener,noreferrer",
    );
    type("https://example.org");
    key("Enter");
    expect(external).toHaveBeenLastCalledWith(
      "https://example.org/",
      "_blank",
      "noopener,noreferrer",
    );
    expect(onOpen).toHaveBeenCalledOnce();
  } finally {
    await close();
  }
});

test("Desktop can reopen a history suggestion from New tab while Web keeps its own behavior", async () => {
  const { recordBrowserPage, forgetBrowserTab } = await import("../../lib/browser-history");
  const { type, key, ui, onOpen, close } = await setup(true);
  try {
    recordBrowserPage("other", "https://example.org/guide", "Reference Manual");
    type("manual");
    expect(ui.getByRole("option", { selected: true }).textContent).toContain("Reference Manual");
    key("Enter");
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ content: { kind: "browser", url: "https://example.org/guide" } }),
    );
  } finally {
    forgetBrowserTab("other");
    await close();
  }
});

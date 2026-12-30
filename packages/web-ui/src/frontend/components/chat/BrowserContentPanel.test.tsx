import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import { clearBrowserHistory, findBrowserHistory } from "../../lib/browser-history";
import type { BrowserRequest } from "../../lib/desktop-browser";
import { usePanelTabs } from "../../hooks/usePanelTabs";
import { removeSessionPanels } from "../../state/panel-tabs-store";
import { i18n } from "../../i18n/setup";
import { BrowserContentPanel } from "./BrowserContentPanel";
import { PanelTabs } from "./PanelTabs";

test("retains the native tab across session switches and closes it when removed", async () => {
  const window = new Window({ url: "http://127.0.0.1:8080" });
  let loading = true;
  let progress: number | null = 0.42;
  let pageUrl = "https://example.com/settings";
  let pageTitle = "Example settings";
  let rejectNavigation = true;
  const invoke = vi.fn(
    async (_command: string, { request }: { id: string; request: BrowserRequest }) => {
      if (request.action === "navigate") {
        if (rejectNavigation) throw new Error("Page unavailable");
        pageUrl = request.url;
        pageTitle = "Local docs";
      }
      if (request.action === "status")
        return JSON.stringify({
          url: pageUrl,
          title: pageTitle,
          loading,
          progress,
        });
      if (request.action === "location") return "https://example.com/settings";
      return null;
    },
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
  const View = ({ scope }: { scope: string }) => {
    const panel = usePanelTabs(scope);
    return (
      <>
        <button
          onClick={() => panel.add({ id, title: "example.com", content: { kind: "browser", url } })}
        >
          Open tab
        </button>
        <output>{panel.tabs[0]?.title}</output>
        {panel.tabs.map(
          (tab) =>
            tab.content.kind === "browser" && (
              <BrowserContentPanel
                key={tab.id}
                id={tab.id}
                url={tab.content.url}
                visible={panel.open}
                onTitleChange={(title, url) => panel.rename(tab.id, title, url)}
              />
            ),
        )}
        <PanelTabs key={scope} {...panel} />
      </>
    );
  };
  try {
    await i18n.changeLanguage("en");
    const view = render(<View scope="first" />);
    fireEvent.click(view.getByText("Open tab"));
    await waitFor(() => called(show()));
    await waitFor(() => expect(view.getByRole("status").textContent).toBe("Example settings"), {
      timeout: 2000,
    });
    expect(view.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("42");
    expect(findBrowserHistory("")).toEqual([]);
    const address = view.getByRole("combobox", { name: "Search or enter a URL" });
    expect(view.getByDisplayValue("https://example.com/settings")).toBe(address);
    expect(
      invoke.mock.calls.some(([, args]) => ["title", "location"].includes(args.request.action)),
    ).toBe(false);
    loading = false;
    pageTitle = " ";
    await waitFor(() => expect(view.getByRole("status").textContent).toBe("example.com"), {
      timeout: 2000,
    });
    await waitFor(() =>
      expect(view.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100"),
    );
    expect(view.getByRole("progressbar").getAttribute("data-complete")).toBe("true");
    await waitFor(() => expect(view.queryByRole("progressbar")).toBeNull());
    progress = null;
    loading = true;
    fireEvent.click(view.getByRole("button", { name: "Reload" }));
    expect(view.getByRole("progressbar").getAttribute("data-complete")).toBe("false");
    await waitFor(() => called({ action: "reload" }));
    expect(view.getByRole("progressbar").hasAttribute("aria-valuenow")).toBe(false);
    loading = false;
    await waitFor(() => expect(view.queryByRole("progressbar")).toBeNull());
    pageUrl = "https://example.com/next";
    await waitFor(() => expect(view.getByDisplayValue(pageUrl)).toBe(address));
    expect(view.getByRole("progressbar")).toBeTruthy();
    address.focus();
    fireEvent.change(address, { target: { value: "localhost:5173/docs" } });
    fireEvent.keyDown(address, { key: "Enter" });
    await waitFor(() => called({ action: "navigate", url: "http://localhost:5173/docs" }));
    expect(view.getAllByRole("tab")).toHaveLength(1);
    rejectNavigation = false;
    fireEvent.click(await view.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(view.getByDisplayValue("http://localhost:5173/docs")).toBe(address));
    await waitFor(() =>
      expect(findBrowserHistory("local docs")[0]?.url).toBe("http://localhost:5173/docs"),
    );
    expect(invoke.mock.calls.filter(([, args]) => args.request.action === "navigate")).toHaveLength(
      2,
    );
    expect(clearBrowserHistory(0)).toBe(true);
    width = 320;
    await waitFor(() => called(show()));
    expect(invoke).not.toHaveBeenCalledWith("browser_tab", { id, request: { action: "hide" } });
    invoke.mockClear();
    view.rerender(<View scope="second" />);
    await waitFor(() => called({ action: "hide" }));
    expect(view.queryByRole("button", { name: "Reload" })).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("browser_tab", { id, request: { action: "close" } });
    view.rerender(<View scope="first" />);
    const restored = { ...show(), url: pageUrl };
    await waitFor(() => called(restored));
    expect(findBrowserHistory("")).toEqual([]);
    expect(invoke).not.toHaveBeenCalledWith("browser_tab", { id, request: { action: "close" } });
    invoke.mockClear();
    const tab = view.getByRole("tab");
    fireEvent.contextMenu(tab, { button: 2 });
    await waitFor(() => called({ action: "hide" }));
    fireEvent.pointerDown(view.getByRole("button", { name: "Open tab" }));
    await waitFor(() => called(restored));
    fireEvent.contextMenu(tab, { button: 2 });
    fireEvent.click(view.getByRole("menuitem", { name: "Close" }));
    await waitFor(() => called({ action: "close" }));
  } finally {
    cleanup();
    removeSessionPanels(["first", "second"]);
    bounds.mockRestore();
    await i18n.changeLanguage(language);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

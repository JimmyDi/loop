// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from "@testing-library/react/pure";
import { afterEach, expect, test, vi } from "vitest";

import "../../i18n/setup";
import { findBrowserHistory, forgetBrowserTab, recordBrowserPage } from "../../lib/browser-history";
import { useWorkspace } from "../../state/workspace-store";
import { removeSessionPanels, usePanelTabsStore } from "../../state/panel-tabs-store";
import { BrowserHistory } from "./BrowserHistory";

afterEach(() => {
  cleanup();
  removeSessionPanels(["chat"]);
  useWorkspace.setState({ active: undefined });
  forgetBrowserTab("tab");
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("search, reopen, remove and clear only confirmed periods from the built-in history", () => {
  const close = vi.fn();
  const confirm = vi.fn(() => true).mockReturnValueOnce(false);
  vi.stubGlobal("confirm", confirm);
  const now = Date.now();
  const time = vi.spyOn(Date, "now").mockReturnValue(now - 7_200_000);
  recordBrowserPage("tab", "https://example.org/old", "Old page");
  time.mockReturnValue(now);
  recordBrowserPage("tab", "https://example.org/new", "New page");
  useWorkspace.setState({ active: { id: "chat", workspaceId: "example" } });
  const view = render(<BrowserHistory onOpen={close} />);
  const input = view.getByRole("searchbox", { name: "Search history" });
  fireEvent.change(input, { target: { value: "Old" } });
  expect(view.queryByText("New page")).toBeNull();
  fireEvent.click(view.getByText("Old page"));
  expect(close).toHaveBeenCalledOnce();
  expect(usePanelTabsStore.getState().panels.chat?.tabs[0]?.content).toEqual({
    kind: "browser",
    url: "https://example.org/old",
  });
  fireEvent.change(input, { target: { value: "" } });
  fireEvent.change(view.getByRole("combobox"), { target: { value: "1" } });
  const clear = view.getByRole("button", { name: "Clear browsing history" });
  fireEvent.click(clear);
  expect(confirm).toHaveBeenCalledOnce();
  expect(findBrowserHistory("")).toHaveLength(2);
  fireEvent.click(clear);
  expect(view.queryByText("New page")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Remove Old page from history" }));
  expect(findBrowserHistory("")).toEqual([]);
});

// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";

import { i18n } from "../../i18n/setup";
import { BrowserSettings } from "./BrowserSettings";

const mockSnapshot = {
  settings: { mode: "webview", autoSwitch: true },
  sessions: [
    {
      id: "chat",
      title: "Example chat",
      workspaceId: null,
      tabs: 2,
      status: "idle",
      closesAt: Date.now() + 290_000,
    },
  ],
};

test("shows the global mode and countdown and confirms clearing site data before removing the row", async () => {
  const previousLanguage = i18n.language;
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  let settings = mockSnapshot.settings;
  const fetch = vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method === "PUT") settings = JSON.parse(String(init.body));
    return Response.json({
      ...mockSnapshot,
      settings,
      ...(init?.method === "DELETE" && { sessions: [] }),
    });
  });
  vi.stubGlobal("fetch", fetch);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    await i18n.changeLanguage("en");
    const view = render(<BrowserSettings onOpen={() => {}} />);
    expect(await view.findByText("Example chat")).toBeTruthy();
    expect(view.getByText(/Closes in 4:/)).toBeTruthy();
    expect(view.getByText("2 tabs")).toBeTruthy();
    const mode = view.getByRole("button", { name: "Default browser mode" });
    expect(mode.textContent).toBe("Built-in");
    fireEvent.keyDown(mode, { key: "ArrowDown" });
    const webview = view.getByRole("menuitemradio", { name: "Built-in" });
    const headless = view.getByRole("menuitemradio", { name: "Headless" });
    expect(webview.getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(webview, { key: "ArrowDown" });
    expect(document.activeElement).toBe(headless);
    fireEvent.click(headless);
    expect(await view.findByText("Headless")).toBeTruthy();
    const toggle = view.getByRole("switch", { name: "Automatically switch to headless mode" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(await view.findByRole("switch", { checked: false })).toBeTruthy();
    expect(settings).toEqual({ mode: "headless", autoSwitch: false });
    fireEvent.click(view.getByRole("button", { name: "Clear this session’s site data" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(await view.findByText("Browser session closed and its site data cleared.")).toBeTruthy();
    expect(
      fetch.mock.calls.some(
        ([, init]) => init?.method === "DELETE" && init.body === '{"id":"chat","logout":true}',
      ),
    ).toBe(true);
  } finally {
    cleanup();
    await i18n.changeLanguage(previousLanguage);
    vi.unstubAllGlobals();
  }
});

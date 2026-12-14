// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react/pure";
import { expect, test, vi } from "vitest";

import type {
  BrowserSessionStatus,
  HeadlessBrowserSession,
} from "../../../shared/browser-settings";
import { i18n } from "../../i18n/setup";
import { SessionHeader } from "../layout/SessionHeader";
import { ChatBrowserControls } from "./ChatBrowserControls";

test("shows only the current chat's browser and opens manual control when its tab is ready", async () => {
  const language = i18n.language;
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const browser: HeadlessBrowserSession = {
    id: "chat-a",
    workspaceId: null,
    tabs: 0,
    status: "starting",
  };
  const control: object[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/settings/browser?view=status")
        return Response.json([
          {
            id: browser.id,
            status: browser.status,
            canTakeControl: browser.tabs > 0,
            tabs: browser.tabDetails ?? [],
          },
        ]);
      if (path !== "/api/settings/browser/control") throw new Error("Unexpected request");
      const body = JSON.parse(String(init?.body));
      control.push(body);
      if (body.action === "begin") return Response.json({ token: body.tabId + "-token" });
      if (body.action === "preview")
        return Response.json({ width: 1280, height: 720, image: "AQ==" });
      return Response.json({});
    }),
  );
  const fixture = (id: string) => (
    <QueryClientProvider client={client}>
      <SessionHeader trailing={<ChatBrowserControls key={id} sessionId={id} />} />
    </QueryClientProvider>
  );
  try {
    await i18n.changeLanguage("en");
    const view = render(fixture("chat-a"));
    expect((await view.findByRole("status")).textContent).toBe("Browsing");
    const header = within(view.getByRole("banner"));
    const takeControl = header.getByRole("button", { name: "Take control" });
    expect(takeControl.hasAttribute("disabled")).toBe(true);
    browser.status = "running";
    browser.tabs = 2;
    browser.tabDetails = [
      { id: "first-tab", site: "first.example.test" },
      { id: "second-tab", site: "second.example.test" },
    ];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["headless-browser-sessions"] });
    });
    await waitFor(() => expect(takeControl.hasAttribute("disabled")).toBe(false));
    expect(view.getAllByRole("status")).toHaveLength(1);
    expect(view.getAllByRole("button", { name: "Take control" })).toHaveLength(1);
    fireEvent.click(takeControl);
    expect(view.getByRole("dialog", { name: "Take control" })).toBeTruthy();
    expect(control).toEqual([]);
    fireEvent.click(view.getByRole("button", { name: "Tab 2 · second.example.test" }));
    expect(await view.findByRole("button", { name: "Chromium page preview" })).toBeTruthy();
    expect(control).toContainEqual({ id: "chat-a", action: "begin", tabId: "second-tab" });
    const dialog = within(view.getByRole("dialog", { name: "Take control" }));
    const heading = dialog.getByRole("heading", { name: "Take control" });
    expect(heading.nextElementSibling?.textContent).toContain("Press Escape to return control.");
    expect(heading.nextElementSibling?.querySelector("svg")).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Return control" })).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    expect(view.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(control).toContainEqual({ id: "chat-a", action: "end", token: "second-tab-token" }),
    );
    browser.status = "idle";
    browser.tabs = 1;
    browser.tabDetails = [{ id: "first-tab", site: "first.example.test" }];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["headless-browser-sessions"] });
    });
    await view.findByTitle("Headless browser is open and idle");
    fireEvent.click(takeControl);
    expect(view.getByRole("dialog", { name: "Take control" })).toBeTruthy();
    expect(await view.findByRole("button", { name: "Chromium page preview" })).toBeTruthy();
    expect(control).toContainEqual({ id: "chat-a", action: "begin", tabId: "first-tab" });
    view.rerender(fixture("chat-b"));
    expect(view.queryByRole("status")).toBeNull();
    expect(view.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(control).toContainEqual({ id: "chat-a", action: "end", token: "first-tab-token" }),
    );
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
  }
});

test("keeps the chat header icon until the browser session is removed", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const language = i18n.language;
  const queryKey = ["headless-browser-sessions"];
  const browser: BrowserSessionStatus = {
    id: "chat-a",
    status: "idle",
    canTakeControl: true,
    tabs: [{ id: "tab-a", site: "example.test" }],
  };
  let sessions = [browser];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(sessions)),
  );
  const refresh = () => client.invalidateQueries({ queryKey });

  try {
    await i18n.changeLanguage("en");
    const view = render(
      <QueryClientProvider client={client}>
        <ChatBrowserControls sessionId="chat-a" />
      </QueryClientProvider>,
    );
    const button = await view.findByRole("button", { name: "Take control" });
    expect(button.hasAttribute("disabled")).toBe(false);

    for (const [status, title] of [
      ["error", "Headless browser is unavailable"],
      ["logout", "Clearing headless browser site data…"],
    ] as const) {
      sessions = [{ ...browser, status, canTakeControl: false, tabs: [] }];
      await act(refresh);
      await view.findByTitle(title);
      expect(view.getByRole("button", { name: "Take control" })).toBe(button);
      expect(button.hasAttribute("disabled")).toBe(true);
    }

    sessions = [];
    await act(refresh);
    await waitFor(() => expect(view.queryByRole("button", { name: "Take control" })).toBeNull());
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
  }
});

test("renders desktop icon button for sandbox sessions and opens side panel lazily on click", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const language = i18n.language;
  const openDesktop = vi.fn();
  const sessions: BrowserSessionStatus[] = [
    {
      id: "chat-sandbox",
      status: "running",
      engine: "sandbox",
      sandboxId: "sb-1",
      controller: "agent",
      canTakeControl: true,
      tabs: [],
    },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(sessions)),
  );

  try {
    await i18n.changeLanguage("en");
    const view = render(
      <QueryClientProvider client={client}>
        <ChatBrowserControls sessionId="chat-sandbox" onOpenDesktop={openDesktop} />
      </QueryClientProvider>,
    );
    const button = await view.findByRole("button", { name: "Open sandbox desktop" });
    expect(view.queryByRole("status")).toBeNull();
    expect(openDesktop).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(openDesktop).toHaveBeenCalledTimes(1);
    expect(view.queryByRole("dialog")).toBeNull();
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
  }
});

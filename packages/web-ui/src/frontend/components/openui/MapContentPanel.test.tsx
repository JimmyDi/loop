// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import type { Message, SessionSnapshot } from "../../../shared/protocol";
import "../../i18n/setup";
import { useChatWorkspaceSession } from "../../hooks/useChatWorkspaceSession";
import { usePanelTabsStore } from "../../state/panel-tabs-store";
import { ChatWorkspace } from "../chat/ChatWorkspace";
import { mountRouteMap } from "./route-map";

vi.mock("../../hooks/useChatWorkspaceSession", () => ({ useChatWorkspaceSession: vi.fn() }));
vi.mock("../../lib/lazy-composer", () => ({ ChatComposer: () => null }));
vi.mock("./route-map", () => ({ mountRouteMap: vi.fn() }));

afterEach(() => {
  cleanup();
  usePanelTabsStore.setState({ panels: {} });
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

test("opens each map in one interactive workspace tab and preserves selection while switching", async () => {
  const source = [
    'root = Stack([first, RouteMap("Walk", [{name: "South", longitude: 30, latitude: 40}])])',
    'first = RouteMap("Walk", [{name: "North", longitude: 10, latitude: 20, detail: "Start here"}])',
  ].join("\n");
  const fence = "```";
  const assistant = {
    role: "assistant",
    timestamp: 2,
    stopReason: "stop",
    content: [{ type: "text", text: [fence + "openui", source, fence].join("\n") }],
  } as Extract<Message, { role: "assistant" }>;
  const snapshot: SessionSnapshot = {
    sessionId: "maps",
    streamId: "stream",
    workspaceId: null,
    operation: "idle",
    model: { id: "test", name: "Test", provider: "test" },
    tools: {},
    state: {
      messages: [{ role: "user", timestamp: 1, content: "Show two maps" }, assistant],
      isRunning: false,
      hasPendingSave: false,
      outcome: "idle",
      listenerErrors: [],
    },
  };
  vi.mocked(useChatWorkspaceSession).mockReturnValue({
    snapshot,
    connected: false,
    error: null,
    retry: vi.fn(),
  });
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) =>
      Response.json(input.endsWith("/navigation") ? { previews: [], bookmarks: [] } : []),
    ),
  );
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const maps = new Map<HTMLElement, ReturnType<typeof mountRouteMap>>();
  vi.mocked(mountRouteMap).mockImplementation((element) => {
    const map = { focus: vi.fn(), setRoute: vi.fn(), dispose: vi.fn() };
    maps.set(element, map);
    return map;
  });
  await import("../chat/OpenUiCard");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = render(
    <QueryClientProvider client={client}>
      <ChatWorkspace id="maps" />
    </QueryClientProvider>,
  );
  try {
    await act(async () => vi.dynamicImportSettled());
    const openers = await within(ui.getByRole("main")).findAllByRole("button", {
      name: "Open map in side panel",
    });
    expect(openers).toHaveLength(2);
    fireEvent.click(openers[0]!);
    await act(async () => vi.dynamicImportSettled());
    const first = await ui.findByRole("tabpanel", { name: "Walk" });
    const firstMap = first.querySelector<HTMLElement>(".loop-openui-map-viewport")!;
    await waitFor(() => expect(maps.has(firstMap)).toBe(true));
    expect(within(first).queryByRole("button", { name: "Open map in side panel" })).toBeNull();
    fireEvent.click(within(first).getByRole("button", { name: "North" }));
    expect(maps.get(firstMap)?.focus).toHaveBeenCalledWith(10, 20);
    expect(within(first).getByText("Start here")).toBeTruthy();

    fireEvent.click(openers[1]!);
    const tabs = ui.getAllByRole("tab", { name: "Walk" });
    expect(tabs).toHaveLength(2);
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    expect(within(ui.getByRole("tabpanel")).getByRole("button", { name: "South" })).toBeTruthy();

    fireEvent.click(openers[0]!);
    expect(ui.getAllByRole("tab", { name: "Walk" })).toHaveLength(2);
    expect(ui.getByRole("tabpanel")).toBe(first);
    expect(within(first).getByText("Start here")).toBeTruthy();
    fireEvent.click(ui.getAllByRole("button", { name: "Close Walk tab" })[0]!);
    expect(maps.get(firstMap)?.dispose).toHaveBeenCalledOnce();
    expect(within(ui.getByRole("tabpanel")).getByRole("button", { name: "South" })).toBeTruthy();
  } finally {
    ui.unmount();
    client.clear();
  }
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import i18n from "i18next";
import "../../i18n/setup";
import { useTheme } from "../../state/theme-store";
import { desktopSize } from "./useDesktopViewport";
import { SandboxDesktopPanel } from "./SandboxDesktopPanel";

test("adaptive desktop stays within the fixed pixel budget", () => {
  for (const [w, h] of [
    [400, 900],
    [500, 900],
    [750, 980],
    [2560, 1440],
    [250, 3000],
    [3000, 250],
  ] as const) {
    const { width, height } = desktopSize(w, h);
    expect(width).toBeGreaterThanOrEqual(800);
    expect(height).toBeGreaterThanOrEqual(480);
    expect(Math.max(width, height)).toBeLessThanOrEqual(1920);
    expect(width * height).toBeLessThanOrEqual(1280 * 800);
  }
});

const commandMock = vi.fn();

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return {
    ...actual,
    command: (...args: unknown[]) => commandMock(...args),
  };
});

afterEach(() => {
  cleanup();
  commandMock.mockReset();
});

test("lazy-mounts viewer only when visible and toggles takeover/release leases", async () => {
  await i18n.changeLanguage("en");
  commandMock.mockResolvedValue({
    sessionId: "chat-1",
    sandboxId: "sb-1",
    state: "running",
    controller: "human",
  });

  const view = render(<SandboxDesktopPanel sessionId="chat-1" visible={false} />);
  expect(view.container.querySelector("iframe")).toBeNull();

  view.rerender(<SandboxDesktopPanel sessionId="chat-1" visible={true} />);
  const iframe = view.container.querySelector("iframe");
  expect(iframe?.getAttribute("src")).toContain("/api/sandbox-desktop/chat-1/viewer?mode=watch");

  fireEvent.click(view.getByRole("button", { name: "Take control" }));
  await waitFor(() =>
    expect(commandMock).toHaveBeenCalledWith("/sandbox-desktop/chat-1/takeover", {}),
  );
  await waitFor(() =>
    expect(view.container.querySelector("iframe")?.getAttribute("src")).toContain("mode=control"),
  );

  // Hiding the panel automatically releases human control so background agents are not blocked.
  view.rerender(<SandboxDesktopPanel sessionId="chat-1" visible={false} />);
  await waitFor(() =>
    expect(commandMock).toHaveBeenCalledWith("/sandbox-desktop/chat-1/release", {}),
  );
  expect(view.container.querySelector("iframe")).toBeNull();
});

test("resizes only the connected viewer, switches to fixed mode and supports fullscreen", async () => {
  await i18n.changeLanguage("en");
  const previous = useTheme.getState().theme;
  useTheme.setState({ theme: "dark" });
  let measure: (width: number, height: number) => void = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: (entries: unknown[]) => void) {
        measure = (width, height) => callback([{ contentRect: { width, height } }]);
      }
      observe() {
        measure(600, 800);
      }
      disconnect = disconnect;
    },
  );
  try {
    commandMock.mockResolvedValueOnce({ status: "busy" }).mockResolvedValue({ status: "applied" });
    const view = render(<SandboxDesktopPanel sessionId="chat-1" visible />);
    const frame = view.container.querySelector("iframe")!;
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: window.location.origin,
        source: frame.contentWindow,
        data: { source: "loop-sandbox-desktop", type: "connected" },
      }),
    );
    measure(710, 955);
    measure(750, 980);
    await waitFor(() =>
      expect(commandMock).toHaveBeenCalledWith("/sandbox-desktop/chat-1/resize", {
        width: 800,
        height: 1045,
        theme: "dark",
      }),
    );
    await waitFor(() => expect(commandMock).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(commandMock.mock.calls[1]).toEqual(commandMock.mock.calls[0]);
    fireEvent.click(view.getByRole("button", { name: "Set to 1280 × 800" }));
    expect(view.getByRole("button", { name: "Fit panel" })).toBeTruthy();
    await waitFor(() =>
      expect(commandMock).toHaveBeenCalledWith("/sandbox-desktop/chat-1/resize", {
        width: 1280,
        height: 800,
        theme: "dark",
      }),
    );
    act(() => useTheme.setState({ theme: "light" }));
    await waitFor(() =>
      expect(commandMock).toHaveBeenCalledWith("/sandbox-desktop/chat-1/resize", {
        width: 1280,
        height: 800,
        theme: "light",
      }),
    );
    fireEvent.click(view.getByRole("button", { name: "Fullscreen" }));
    expect(view.getByRole("button", { name: "Exit fullscreen" })).toBeTruthy();
    expect(view.container.querySelector("iframe")).toBe(frame);
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    useTheme.setState({ theme: previous });
  }
});

test("shows matching status and action tooltips through a control handoff", async () => {
  await i18n.changeLanguage("en");
  commandMock.mockResolvedValue({});
  const view = render(<SandboxDesktopPanel sessionId="chat-1" visible />);
  const signal = (type: string) =>
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: window.location.origin,
        source: view.container.querySelector("iframe")!.contentWindow,
        data: { source: "loop-sandbox-desktop", type },
      }),
    );
  const tooltip = (element: HTMLElement) =>
    element.parentElement?.querySelector(".icon-action-tooltip")?.textContent;
  const status = view.getByRole("button", { name: "Connecting to desktop… · Take control" });
  expect(status.tabIndex).toBe(0);
  expect(tooltip(status)).toBe("Connecting to desktop… · Take control");
  signal("connected");
  expect(tooltip(status)).toBe("Watching live (read-only) · Take control");
  const take = view.getByRole("button", { name: "Take control" });
  expect(tooltip(take)).toBe("Take control");
  expect(take.querySelector("svg")).toBeTruthy();
  fireEvent.click(status);
  const release = await view.findByRole("button", { name: "Return control" });
  signal("connected");
  expect(tooltip(status)).toBe("Controlling desktop · Return control");
  expect(tooltip(release)).toBe("Return control");
  commandMock.mockRejectedValueOnce(new Error("Release failed"));
  fireEvent.click(status);
  await waitFor(() => expect(status.hasAttribute("disabled")).toBe(false));
  expect(commandMock).toHaveBeenCalledTimes(2);
  signal("disconnected");
  expect(tooltip(status)).toBe("Desktop stream disconnected · Return control");
  fireEvent.click(status);
  expect(commandMock).toHaveBeenLastCalledWith("/sandbox-desktop/chat-1/release", {});
  await view.findByRole("button", { name: "Take control" });
  expect(commandMock).toHaveBeenCalledTimes(3);
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import i18n from "i18next";
import "../../i18n/setup";
import { SandboxDesktopPanel } from "./SandboxDesktopPanel";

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

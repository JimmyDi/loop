import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { PanelLauncher } from "./PanelLauncher";

test("the new tab opens Files from the launcher card", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const onOpen = vi.fn();
  const client = new QueryClient();
  const launcher = () => (
    <QueryClientProvider client={client}>
      <PanelLauncher sessionId="example" visible onOpen={onOpen} />
    </QueryClientProvider>
  );
  try {
    const ui = render(launcher());
    expect(ui.getByRole("heading", { name: "Open" })).toBeTruthy();
    expect(ui.queryByRole("button", { name: "Terminal" })).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Files" }));
    expect(onOpen).toHaveBeenLastCalledWith({
      id: "workspace:files",
      title: "Files",
      content: { kind: "project-files" },
    });
    fireEvent.click(ui.getByRole("button", { name: "Changes" }));
    expect(onOpen).toHaveBeenLastCalledWith({
      id: "workspace:changes",
      title: "Changes",
      content: { kind: "project-changes" },
    });
    Object.assign(window, {
      __LOOP_DESKTOP_TERMINAL__: true,
      __TAURI_INTERNALS__: { invoke: vi.fn() },
    });
    ui.rerender(launcher());
    fireEvent.click(ui.getByRole("button", { name: "Terminal" }));
    expect(onOpen).toHaveBeenLastCalledWith({
      id: expect.any(String),
      title: "Terminal",
      content: { kind: "terminal" },
    });
    const remote = window.document.createElement("meta");
    remote.name = "loop-remote";
    window.document.head.append(remote);
    ui.rerender(launcher());
    expect(ui.queryByRole("button", { name: "Terminal" })).toBeNull();
  } finally {
    cleanup();
    client.clear();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

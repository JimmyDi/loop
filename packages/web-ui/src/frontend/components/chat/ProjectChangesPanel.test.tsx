import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ProjectChangesPanel } from "./ProjectChangesPanel";

test("shows the clean layout, loads both diff layers on selection and refreshes", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  let changes: object[] = [];
  const read = vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.endsWith("/diff"))
      return Response.json({ kind: "text", text: "+" + url.searchParams.get("layer") });
    return Response.json({ kind: "ready", changes });
  });
  Object.assign(globalThis, { window, document: window.document, fetch: read });
  const { act, cleanup, fireEvent, render, waitFor, within } = await import(
    "@testing-library/react/pure"
  );
  const client = new QueryClient();
  const view = (visible: boolean, running = false) => (
    <QueryClientProvider client={client}>
      <ProjectChangesPanel sessionId="example" visible={visible} running={running} />
    </QueryClientProvider>
  );
  try {
    const ui = render(view(false));
    expect(read).not.toHaveBeenCalled();
    ui.rerender(view(true));
    const preview = within(ui.getByRole("region", { name: "File diff" }));
    const files = within(ui.getByRole("navigation", { name: "Changed files" }));
    expect(await preview.findByText("No file changes yet")).toBeTruthy();
    expect(files.getByRole("searchbox", { name: "Filter files" })).toBeTruthy();
    expect(files.getByText("No matching files.")).toBeTruthy();
    changes = ["staged", "unstaged"].map((layer) => ({
      path: "example.txt",
      layer,
      status: "M",
      additions: 1,
      deletions: 0,
    }));
    fireEvent.click(ui.getByRole("button", { name: "Refresh changes" }));
    const buttons = await files.findAllByRole("button", { name: /example.txt/ });
    expect(buttons).toHaveLength(2);
    expect(read.mock.calls.some(([url]) => url.includes("/diff?"))).toBe(false);
    fireEvent.click(buttons[0]);
    expect(await preview.findByText("+staged")).toBeTruthy();
    expect(await preview.findByText("+unstaged")).toBeTruthy();
    fireEvent.change(files.getByRole("searchbox"), { target: { value: "absent" } });
    expect(files.getByText("No matching files.")).toBeTruthy();
    const before = read.mock.calls.length;
    ui.rerender(view(true, true));
    ui.rerender(view(true));
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before));
  } finally {
    try {
      await act(async () => {
        cleanup();
        await client.cancelQueries();
        client.clear();
      });
      await window.happyDOM.close();
      await setImmediate();
    } finally {
      Object.assign(globalThis, previous);
    }
  }
});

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
      return Response.json({
        kind: "text",
        text: "@@ -1 +1,2 @@\n context\n+" + url.searchParams.get("layer"),
      });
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
    const divider = ui.getByRole("separator", { name: "Resize changed files list" });
    expect(divider.getAttribute("aria-controls")).toBe(ui.getByRole("navigation").id);
    const body = divider.parentElement!;
    body.getBoundingClientRect = () => new window.DOMRect(0, 0, 600, 400) as DOMRect;
    Object.assign(divider, { setPointerCapture: vi.fn() });
    const pointer = (type: string, clientX: number) =>
      fireEvent(
        divider,
        new window.PointerEvent(type, {
          bubbles: true,
          isPrimary: true,
          pointerId: 1,
          button: 0,
          clientX,
        }) as unknown as Event,
      );
    pointer("pointerdown", 322);
    pointer("pointermove", 250);
    expect(Number(divider.getAttribute("aria-valuenow"))).toBeGreaterThan(48);
    pointer("pointermove", 700);
    pointer("pointerup", 700);
    expect(body.style.getPropertyValue("--project-split-fraction")).toBe("0");
    fireEvent.keyDown(divider, { key: "ArrowRight" });
    expect(divider.getAttribute("aria-valuenow")).toBe("0");
    expect(ui.getByRole("navigation")).toBeTruthy();
    fireEvent.keyDown(divider, { key: "ArrowLeft" });
    expect(Number(divider.getAttribute("aria-valuenow"))).toBeGreaterThan(0);
    changes = ["staged", "unstaged"].map((layer) => ({
      path: "src/tools/example.txt",
      layer,
      status: "M",
      additions: 1,
      deletions: 0,
    }));
    fireEvent.click(ui.getByRole("button", { name: "Refresh changes" }));
    const file = await files.findByRole("button", { name: /example.txt/ });
    expect(files.getAllByRole("button", { name: /example.txt/ })).toHaveLength(1);
    expect(read.mock.calls.some(([url]) => url.includes("/diff?"))).toBe(false);
    fireEvent.click(file);
    expect(await preview.findByText("staged", { selector: "code" })).toBeTruthy();
    expect(await preview.findByText("unstaged", { selector: "code" })).toBeTruthy();
    const folder = files.getByRole("button", { name: "src" });
    fireEvent.click(folder);
    expect(folder.getAttribute("aria-expanded")).toBe("false");
    expect(files.queryByRole("button", { name: /example.txt/ })).toBeNull();
    const search = files.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "tools/example" } });
    expect(files.getByRole("button", { name: /example.txt/ })).toBeTruthy();
    fireEvent.change(search, { target: { value: "absent" } });
    expect(files.getByText("No matching files.")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });
    expect(files.getByRole("button", { name: "src" }).getAttribute("aria-expanded")).toBe("false");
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

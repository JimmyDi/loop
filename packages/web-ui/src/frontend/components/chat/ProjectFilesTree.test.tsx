import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ProjectFilesTree } from "./ProjectFilesTree";

test("loads the page needed to reveal a search result and restores browse scroll after clearing", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  const files = Array.from({ length: 2_000 }, (_, index) => ({
    name: "file-" + index,
    kind: "file",
  }));
  const read = vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.endsWith("/search")) {
      const paths = url.searchParams.get("q") ? ["last.txt"] : [];
      return Response.json({ paths, total: paths.length, truncated: false });
    }
    return url.searchParams.has("offset")
      ? Response.json({
          entries: [{ kind: "file", name: "last.txt" }],
          offset: 2_000,
          truncated: false,
        })
      : Response.json({ entries: files, offset: 0, truncated: true });
  });
  Object.assign(globalThis, { window, document: window.document, fetch: read });
  const { act, cleanup, fireEvent, render, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const select = vi.fn();
  const view = (locate?: { path: string }) => (
    <QueryClientProvider client={client}>
      <ProjectFilesTree
        id="test-tree"
        sessionId="example"
        open
        visible
        onOpen={() => {}}
        select={select}
        locate={locate}
      />
    </QueryClientProvider>
  );
  try {
    const ui = render(view());
    await ui.findByRole("treeitem", { name: "file-0" });
    const scroll = ui.getByRole("navigation", { name: "Project files" });
    scroll.scrollTop = 6_000;
    fireEvent.scroll(scroll);
    expect(ui.getAllByRole("treeitem").length).toBeLessThanOrEqual(60);
    const filter = ui.getByRole("searchbox");
    fireEvent.change(filter, { target: { value: "last" } });
    await ui.findByRole("treeitem", { name: "last.txt" });
    expect(scroll.scrollTop).toBe(0);
    fireEvent.keyDown(filter, { key: "Enter" });
    expect(select).toHaveBeenCalledWith("last.txt");
    fireEvent.click(ui.getByRole("button", { name: "Clear file filter" }));
    expect(scroll.scrollTop).toBe(6_000);
    expect(read.mock.calls.some(([url]) => url.includes("offset=2000"))).toBe(false);
    ui.rerender(view({ path: "last.txt" }));
    const last = await ui.findByRole("treeitem", { name: "last.txt" });
    await waitFor(() => expect(window.document.activeElement).toBe(last));
    expect(read.mock.calls.some(([url]) => url.includes("offset=2000"))).toBe(true);
    expect(ui.queryByRole("treeitem", { name: "Load more files" })).toBeNull();
    fireEvent(
      globalThis.window,
      new window.KeyboardEvent("keydown", { key: "p", ctrlKey: true }) as unknown as Event,
    );
    expect(window.document.activeElement).toBe(filter);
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

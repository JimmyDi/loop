import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ProjectFilesPanel } from "./ProjectFilesPanel";

test("Files loads folders on expansion and preserves the selected preview when the tree closes", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  const get = vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.endsWith("/search")) {
      if (!url.searchParams.get("q"))
        return Response.json({ paths: [], total: 0, truncated: false });
      return Response.json({
        paths: ["deep/unopened/ChatWorkspace.tsx"],
        total: 3,
        truncated: true,
      });
    }
    const path = url.searchParams.get("path");
    if (path === "") return Response.json({ entries: [{ name: "src", kind: "directory" }] });
    if (path === "src")
      return Response.json({ entries: [{ name: "sample #.html", kind: "file" }] });
    return Response.json({ kind: "text", text: "<script>sample</script>" });
  });
  Object.assign(globalThis, { window, document: window.document, fetch: get });
  const { act, cleanup, fireEvent, render, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  try {
    const panel = (visible: boolean) => (
      <QueryClientProvider client={client}>
        <ProjectFilesPanel sessionId="example" visible={visible} />
      </QueryClientProvider>
    );
    const ui = render(panel(false));
    expect(get).not.toHaveBeenCalled();
    expect(window.document.activeElement).not.toBe(
      ui.getByRole("searchbox", { name: "Filter files" }),
    );
    ui.rerender(panel(true));
    expect(window.document.activeElement).toBe(ui.getByRole("searchbox", { name: "Filter files" }));
    expect(ui.getByRole("heading", { name: "Open file" })).toBeTruthy();
    expect(ui.getByText("Select a file from the workspace tree")).toBeTruthy();
    const folder = await ui.findByRole("treeitem", { name: "src" });
    expect(
      get.mock.calls.filter(([url]) => url.includes("project-files?")).map(([url]) => url),
    ).toEqual(["/api/sessions/example/project-files?path="]);
    fireEvent.click(folder);
    expect(folder.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(await ui.findByRole("treeitem", { name: "sample #.html" }));
    expect(ui.queryByRole("heading", { name: "Open file" })).toBeNull();
    const preview = await ui.findByRole("region", { name: "File preview" });
    await waitFor(() =>
      expect(preview.querySelector("pre")?.textContent).toBe("<script>sample</script>"),
    );
    expect(ui.container.querySelector("script")).toBeNull();
    const toggle = ui.getByRole("button", { name: "Hide file tree" });
    const wrap = ui.getByRole("button", { name: "Wrap lines", pressed: true });
    expect(wrap.nextElementSibling).toBe(toggle);
    expect(wrap.getAttribute("aria-controls")).toBe(preview.id);
    expect(preview.getAttribute("data-wrap")).toBe("true");
    fireEvent.click(wrap);
    expect(wrap.getAttribute("aria-pressed")).toBe("false");
    expect(preview.getAttribute("data-wrap")).toBe("false");
    const tree = ui.getByRole("navigation", { name: "Project files" });
    expect(toggle.getAttribute("aria-controls")).toBe(tree.id);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(ui.getByRole("button", { name: "Show file tree" })).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(ui.queryByRole("navigation", { name: "Project files" })).toBeNull();
    expect(preview.querySelector("pre")?.textContent).toBe("<script>sample</script>");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(ui.getByRole("navigation", { name: "Project files" })).toBe(tree);
    expect(preview.getAttribute("data-wrap")).toBe("false");
    fireEvent.click(wrap);
    expect(preview.getAttribute("data-wrap")).toBe("true");
    expect(ui.getByRole("treeitem", { name: "sample #.html" }).getAttribute("aria-current")).toBe(
      "true",
    );
    const separatorLabel = { name: "Resize project file tree" };
    const separator = ui.getByRole("separator", separatorLabel);
    separator.parentElement!.getBoundingClientRect = () =>
      ({ left: 100, right: 700, width: 600 }) as DOMRect;
    const release = vi.fn();
    Object.assign(separator, { setPointerCapture: vi.fn(), releasePointerCapture: release });
    const pointer = (type: string, clientX: number) =>
      fireEvent(
        separator,
        new window.PointerEvent(type, {
          bubbles: true,
          isPrimary: true,
          pointerId: 1,
          button: 0,
          clientX,
        }) as unknown as Event,
      );

    pointer("pointerdown", 441);
    pointer("pointermove", 100);
    expect(separator.getAttribute("aria-valuenow")).toBe("100");
    pointer("pointermove", 580);
    expect(separator.getAttribute("aria-valuenow")).toBe("0");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    pointer("pointermove", 590);
    expect(release).toHaveBeenCalledWith(1);
    expect(ui.queryByRole("separator", separatorLabel)).toBeNull();
    expect(ui.queryByRole("navigation", { name: "Project files" })).toBeNull();
    expect(window.document.activeElement).toBe(toggle);
    expect(preview.querySelector("pre")?.textContent).toBe("<script>sample</script>");

    fireEvent.click(toggle);
    const reopenedSeparator = ui.getByRole("separator", separatorLabel);
    expect(reopenedSeparator.getAttribute("aria-valuenow")).toBe("0");
    fireEvent.keyDown(reopenedSeparator, { key: "ArrowLeft" });
    expect(Number(reopenedSeparator.getAttribute("aria-valuenow"))).toBeGreaterThan(0);
    fireEvent.keyDown(reopenedSeparator, { key: "ArrowRight" });
    expect(reopenedSeparator.getAttribute("aria-valuenow")).toBe("0");
    fireEvent.keyDown(reopenedSeparator, { key: "ArrowRight" });
    expect(ui.queryByRole("navigation", { name: "Project files" })).toBeNull();

    fireEvent.click(toggle);
    const filterInput = ui.getByRole("searchbox", { name: "Filter files" });
    expect(window.document.activeElement).toBe(filterInput);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fireEvent.change(filterInput, { target: { value: "c" } });
      fireEvent.change(filterInput, { target: { value: "ChatWorkspace" } });
      expect(get.mock.calls.some(([input]) => input.endsWith("q=chatworkspace"))).toBe(false);
      act(() => {
        vi.advanceTimersByTime(200);
      });
    } finally {
      vi.useRealTimers();
    }
    const match = await ui.findByRole("treeitem", { name: "ChatWorkspace.tsx" });
    expect(match.querySelector("mark")?.textContent).toBe("ChatWorkspace");
    expect(match.getAttribute("aria-level")).toBe("3");
    expect(ui.getByRole("status").textContent).toBe("Showing 1 of 3 matches");
    expect(ui.getByRole("treeitem", { name: "deep" }).getAttribute("aria-expanded")).toBe("true");
    expect(ui.queryByRole("treeitem", { name: "sample #.html" })).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Clear file filter" }));
    expect((filterInput as HTMLInputElement).value).toBe("");
    expect(ui.getByRole("treeitem", { name: "sample #.html" }).getAttribute("aria-current")).toBe(
      "true",
    );
    expect(ui.queryByRole("treeitem", { name: "ChatWorkspace.tsx" })).toBeNull();
    expect(get.mock.calls.map(([input]) => input)).toEqual(
      expect.arrayContaining([
        "/api/sessions/example/project-files?path=",
        "/api/sessions/example/project-files?path=src",
        "/api/sessions/example/project-files/preview?path=src%2Fsample+%23.html",
        "/api/sessions/example/project-files/search?q=",
        "/api/sessions/example/project-files/search?q=chatworkspace",
      ]),
    );
    expect(get.mock.calls.some(([input]) => input.includes("path=deep"))).toBe(false);
    expect(get.mock.calls.some(([input]) => input.endsWith("q=c"))).toBe(false);
  } finally {
    try {
      await act(async () => {
        cleanup();
        await client.cancelQueries();
        client.clear();
      });
      await window.happyDOM.close();
      // React's queued passive effects can still read window.event after unmount.
      await setImmediate();
    } finally {
      Object.assign(globalThis, previous);
    }
  }
});

import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import type { SessionArtifactEntry } from "../../../shared/artifacts";
import type { SessionSnapshot } from "../../../shared/protocol";
import "../../i18n/setup";
import { useListEvents } from "../../hooks/useListEvents";
import { removeSessionPanels } from "../../state/panel-tabs-store";
import { useSessions } from "../../state/session-store";
import { useWorkspace } from "../../state/workspace-store";
import { ChatWorkspace } from "./ChatWorkspace";

vi.mock("../../lib/lazy-composer", () => ({ ChatComposer: () => null }));

test("keeps workspace and artifact header buttons independent while browsing the current chat", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    EventSource: globalThis.EventSource,
    fetch: globalThis.fetch,
  };
  const sessions = useSessions.getState();
  const workspace = useWorkspace.getState();
  let listSource: LocalSource | undefined;
  class LocalSource {
    onmessage?: (event: { data: string }) => void;
    constructor(url: string) {
      if (url === "/api/workspaces/events") listSource = this;
    }
    close() {}
  }
  Object.assign(globalThis, { window, document: window.document, EventSource: LocalSource });
  const { act, cleanup, fireEvent, render, waitFor, within } = await import(
    "@testing-library/react/pure"
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const first = "artifact-source";
  const second = "artifact-other";
  const createdAt = "2026-01-01T12:00:00.000Z";
  const firstFile = {
    sessionId: first,
    artifactId: "one",
    name: "Preview.png",
    size: 2048,
    createdAt,
  };
  const secondFile = {
    sessionId: first,
    artifactId: "two",
    name: "Report.pdf",
    size: 100,
    createdAt,
  };
  let files: SessionArtifactEntry[] = [];
  for (const sessionId of [first, second]) {
    client.setQueryData(["session", sessionId], {
      sessionId,
      workspaceId: "project",
      streamId: "stream-" + sessionId,
      operation: "idle",
      tools: {},
      model: { provider: "example", id: "example", name: "Example" },
      state: {
        messages: [],
        isRunning: false,
        hasPendingSave: false,
        outcome: "idle",
        listenerErrors: [],
      },
    } satisfies SessionSnapshot);
  }
  client.setQueryData(["projects"], [{ id: "project", name: "Example", cwd: "example" }]);
  const requested: string[] = [];
  const mutations: string[] = [];
  let secondDeleteFails = true;
  globalThis.fetch = (async (url, init) => {
    const path = String(url);
    if (init?.method === "DELETE") {
      mutations.push("DELETE " + path);
      if (path.endsWith("/two") && secondDeleteFails)
        return Response.json(
          { code: "operation_failed", message: "Test failure" },
          { status: 500 },
        );
      files = files.filter((item) => item.artifactId !== path.split("/").at(-1));
      return new Response(null, { status: 204 });
    }
    if (init?.method === "POST") {
      mutations.push("POST " + path);
      return Response.json(path === "/api/sessions" ? { sessionId: "new-artifact-task" } : {});
    }
    if (path.includes("/project-files?"))
      return Response.json({ entries: [], offset: 0, truncated: false });
    if (path.endsWith("/project-files/search?q=read"))
      return Response.json({ paths: ["docs/Read me.txt"], total: 1, truncated: false });
    if (path.endsWith("/project-files/preview?path=docs%2FRead+me.txt"))
      return Response.json({ kind: "text", text: "Project preview" });
    if (path.includes("/project-files/search?"))
      return Response.json({ paths: [], total: 0, truncated: false });
    if (path.endsWith("/project-changes")) return Response.json({ kind: "ready", changes: [] });
    if (path.endsWith("/artifacts")) {
      requested.push(path);
      return Response.json(path === "/api/sessions/" + first + "/artifacts" ? files : []);
    }
    return Response.json(path.endsWith("/navigation") ? { previews: [], bookmarks: [] } : []);
  }) as typeof fetch;

  const Workspace = ({ id }: { id: string }) => {
    useListEvents();
    return <ChatWorkspace id={id} />;
  };
  const page = (id: string) => (
    <QueryClientProvider client={client}>
      <Workspace id={id} />
    </QueryClientProvider>
  );
  let seq = 0;
  const notify = () =>
    act(() =>
      listSource!.onmessage!({
        data: JSON.stringify({
          type: "sessions.changed",
          workspaceId: "project",
          streamId: "lists",
          seq: ++seq,
        }),
      }),
    );
  const button = { name: "Open chat artifacts" };
  try {
    // Load the actual lazy surfaces before starting interaction assertions.
    await Promise.all([
      import("./ChatWorkspacePanel"),
      import("./WorkspacePanel"),
      import("./ProjectChangesPanel"),
    ]);
    const ui = render(page(first));
    await waitFor(() => expect(client.getQueryData(["artifacts", first])).toEqual([]));
    expect(ui.queryByRole("button", button)).toBeNull();

    const header = within(ui.container.querySelector<HTMLElement>(".session-header")!);
    await act(async () => fireEvent.click(header.getByRole("button", { name: "Open panel" })));
    expect(await header.findByRole("tab", { name: "New tab" })).toBeTruthy();
    const search = await ui.findByRole("combobox", { name: "Search files or enter a URL" });
    expect(window.document.activeElement).toBe(search);
    const shortcut = (key: string, shiftKey = false) =>
      fireEvent.keyDown(ui.container, { metaKey: true, key, shiftKey });
    expect(shortcut("t")).toBe(true);
    Object.assign(window, {
      __LOOP_DESKTOP_BROWSER__: true,
      __TAURI_INTERNALS__: { invoke: vi.fn() },
    });
    ui.rerender(page(first));
    expect(shortcut("t")).toBe(false);
    expect(header.getAllByRole("tab", { name: "New tab" })).toHaveLength(2);
    fireEvent.click(header.getAllByRole("button", { name: "Close New tab tab" })[1]!);
    fireEvent.click(header.getByRole("button", { name: "Enter full view" }));
    expect(header.getByRole("button", { name: "Enter split view" })).toBeTruthy();
    expect(shortcut("B", true)).toBe(false);
    expect(header.getByRole("button", { name: "Enter full view" })).toBeTruthy();
    shortcut("B", true);
    expect(header.queryByRole("tab")).toBeNull();
    shortcut("B", true);
    expect(window.document.activeElement).toBe(search);
    Object.assign(window, { __LOOP_DESKTOP_BROWSER__: false });
    ui.rerender(page(first));
    fireEvent.change(search, { target: { value: "Read" } });
    fireEvent.click(await ui.findByRole("option", { name: /Read me.txt/ }));
    expect(await header.findByRole("tab", { name: "Read me.txt", selected: true })).toBeTruthy();
    expect(header.queryByRole("tab", { name: "New tab" })).toBeNull();
    await ui.findByText("Project preview");
    fireEvent.click(header.getByRole("button", { name: "Close Read me.txt tab" }));
    fireEvent.click(header.getByRole("button", { name: "Open panel" }));
    fireEvent.click(await ui.findByRole("button", { name: "Files" }));
    expect(await header.findByRole("tab", { name: "Files", selected: true })).toBeTruthy();
    const filterInput = await ui.findByRole("searchbox", { name: "Filter files" });
    expect(window.document.activeElement).toBe(filterInput);
    fireEvent.click(header.getByRole("button", { name: "New tab" }));
    fireEvent.click(await header.findByRole("button", { name: "Close New tab tab" }));
    expect(header.getByRole("tab", { name: "Files", selected: true })).toBeTruthy();
    fireEvent.click(header.getByRole("button", { name: "Close Files tab" }));
    expect(header.queryByRole("tab")).toBeNull();
    expect(ui.queryByRole("searchbox", { name: "Filter files" })).toBeNull();
    fireEvent.click(header.getByRole("button", { name: "Open panel" }));
    expect(await header.findByRole("tab", { name: "New tab", selected: true })).toBeTruthy();
    fireEvent.click(await ui.findByRole("button", { name: "Files" }));
    expect(await header.findByRole("tab", { name: "Files", selected: true })).toBeTruthy();
    fireEvent.click(header.getByRole("button", { name: "Close panel" }));
    expect(header.queryByRole("tab", { name: "Files" })).toBeNull();
    header.getByRole("button", { name: "Open panel" }).focus();
    fireEvent.click(header.getByRole("button", { name: "Open panel" }));
    expect(window.document.activeElement).toBe(ui.getByRole("searchbox", { name: "Filter files" }));
    fireEvent.click(header.getByRole("button", { name: "Close panel" }));

    files = [firstFile, secondFile];
    notify();
    fireEvent.click(await header.findByRole("button", button));
    const table = await ui.findByRole("region", { name: "Artifacts" });
    const rows = within(table);
    for (const column of ["Name", "Type", "Created", "Size"])
      expect(rows.getByText(column)).toBeTruthy();
    expect(rows.getAllByRole("separator")).toHaveLength(4);
    const dateHandle = rows.getByRole("separator", { name: "Resize Created column" });
    const dateWidth = Number(dateHandle.getAttribute("aria-valuenow"));
    dateHandle.setPointerCapture = vi.fn();
    dateHandle.hasPointerCapture = () => true;
    fireEvent.pointerDown(dateHandle, { button: 0, isPrimary: true, pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(dateHandle, { pointerId: 1, clientX: 130 });
    expect(table.style.getPropertyValue("--artifact-date")).toBe(dateWidth + 30 + "px");
    expect(rows.getAllByRole("link").map((item) => item.textContent)).toEqual([
      "Preview.png",
      "Report.pdf",
    ]);
    expect(rows.getByText("Image")).toBeTruthy();
    expect(rows.getByText("2.0 KB")).toBeTruthy();
    expect(table.querySelector("time")?.dateTime).toBe(createdAt);
    expect(table.querySelector(".artifact-session")).toBeNull();
    const toolbar = () => within(ui.getByRole("group", { name: "Selected artifact actions" }));
    const selection = (name: string) => ui.getByRole("checkbox", { name: "Select " + name });
    const tool = (name: string) => toolbar().getByRole<HTMLButtonElement>("button", { name });
    const labels = ["Download", "Delete", "Add to chat"];
    expect(labels.map((name) => tool(name).disabled)).toEqual([true, true, true]);
    const readDownload = () => {
      const link = toolbar().getByRole("link", { name: "Download" });
      return { href: link.getAttribute("href"), name: link.getAttribute("download") };
    };
    fireEvent.click(selection("Preview.png"));
    expect([tool("Delete").disabled, tool("Add to chat").disabled]).toEqual([false, false]);
    expect(readDownload()).toEqual({
      href: "/api/sessions/artifact-source/artifacts/one",
      name: "Preview.png",
    });
    fireEvent.click(selection("Report.pdf"));
    expect(readDownload()).toEqual({
      href: "/api/sessions/artifact-source/artifacts/archive?id=one&id=two",
      name: "artifacts.tar",
    });
    const menu = (filename: string) => {
      fireEvent.click(ui.getByRole("button", { name: "Actions for " + filename }));
      return within(ui.getByRole("menu"));
    };
    const actions = menu("Preview.png");
    expect(actions.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Open folder",
      "Add to task",
      "Delete artifact",
    ]);
    fireEvent.click(actions.getByRole("menuitem", { name: "Open folder" }));
    await waitFor(() =>
      expect(mutations).toEqual(["POST /api/sessions/artifact-source/artifacts/one/reveal"]),
    );
    fireEvent.click(rows.getByRole("link", { name: "Preview.png" }));
    expect(ui.getByRole("img", { name: "Preview.png" }).getAttribute("src")).toBe(
      "/api/sessions/artifact-source/artifacts/one?preview=1",
    );
    expect(ui.getByRole("link", { name: "Download" }).getAttribute("href")).toBe(
      "/api/sessions/artifact-source/artifacts/one",
    );
    expect(ui.getByRole("tab", { name: "Artifacts" })).toBeTruthy();
    fireEvent.click(header.getByRole("button", { name: "Close panel" }));
    expect(header.getByRole("button", { name: "Open panel" })).toBeTruthy();
    expect(ui.queryByRole("tab", { name: "Artifacts" })).toBeNull();
    fireEvent.click(header.getByRole("button", button));
    expect(ui.getByRole("region", { name: "Artifacts" })).toBe(table);
    fireEvent.click(header.getByRole("button", { name: "New tab" }));
    expect(await header.findByRole("tab", { name: "New tab", selected: true })).toBeTruthy();
    fireEvent.click(await ui.findByRole("button", { name: "Files" }));
    expect(header.getAllByRole("tab", { name: "Files" })).toHaveLength(1);
    fireEvent.click(header.getByRole("button", { name: "New tab" }));
    fireEvent.click(await ui.findByRole("button", { name: "Changes" }));
    expect(await header.findByRole("tab", { name: "Changes", selected: true })).toBeTruthy();
    expect(await ui.findByText("No file changes yet")).toBeTruthy();
    fireEvent.click(header.getByRole("button", button));

    ui.rerender(page(second));
    await waitFor(() => expect(client.getQueryData(["artifacts", second])).toEqual([]));
    expect(ui.queryByRole("button", button)).toBeNull();
    expect(ui.queryByRole("tab", { name: "Preview.png" })).toBeNull();
    ui.rerender(page(first));
    expect(ui.getByRole("tab", { name: "Preview.png" })).toBeTruthy();
    expect(labels.map((name) => tool(name).disabled)).toEqual([true, true, true]);
    fireEvent.click(selection("Preview.png"));
    fireEvent.click(selection("Report.pdf"));

    fireEvent.click(tool("Add to chat"));
    await waitFor(() => expect(useWorkspace.getState().active?.id).toBe("new-artifact-task"));
    expect(mutations).toContain("POST /api/sessions");
    expect(useWorkspace.getState().artifactAttachments["new-artifact-task"]).toEqual([
      { sessionId: first, artifactId: "one", name: "Preview.png" },
      { sessionId: first, artifactId: "two", name: "Report.pdf" },
    ]);

    const promptDelete = () => {
      fireEvent.click(tool("Delete"));
      return within(ui.getByRole("dialog", { name: "Delete selected artifacts" }));
    };
    fireEvent.click(promptDelete().getByRole("button", { name: "Cancel" }));
    expect(mutations.filter((request) => request.startsWith("DELETE"))).toEqual([]);
    fireEvent.click(promptDelete().getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(ui.queryByRole("tab", { name: "Preview.png" })).toBeNull());
    expect(mutations.filter((request) => request.startsWith("DELETE"))).toEqual([
      "DELETE /api/sessions/artifact-source/artifacts/one",
      "DELETE /api/sessions/artifact-source/artifacts/two",
    ]);
    expect(ui.getByRole("link", { name: "Report.pdf" })).toBeTruthy();
    secondDeleteFails = false;
    const retry = await ui.findByRole("dialog", { name: "Delete artifact" });
    fireEvent.click(within(retry).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(ui.queryByRole("tab", { name: "Artifacts" })).toBeNull());
    expect(mutations.at(-1)).toBe("DELETE /api/sessions/artifact-source/artifacts/two");
    expect(ui.queryByRole("button", button)).toBeNull();
    expect(new Set(requested)).toEqual(
      new Set([
        "/api/sessions/artifact-source/artifacts",
        "/api/sessions/artifact-other/artifacts",
      ]),
    );
  } finally {
    try {
      await act(async () => {
        cleanup();
        await client.cancelQueries();
        client.clear();
        removeSessionPanels([first, second]);
        useSessions.setState(sessions, true);
        useWorkspace.setState(workspace, true);
      });
      await window.happyDOM.close();
      await setImmediate();
    } finally {
      Object.assign(globalThis, previous);
    }
  }
});

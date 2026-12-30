import { setImmediate, setTimeout as sleep } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";

import type { Project, SessionSummary } from "../../../shared/protocol";
import { i18n } from "../../i18n/setup";
import { useWorkspace } from "../../state/workspace-store";
import { Sidebar } from "./Sidebar";

test("Sidebar exposes its accessible content and state", () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Sidebar />
    </QueryClientProvider>,
  );

  expect(html).toContain("Projects");
  expect(html).toContain("Automation");
  expect(html.indexOf("Automation")).toBeGreaterThan(html.indexOf("New task"));
  expect(html.indexOf("Automation")).toBeLessThan(html.indexOf("sidebar-scroll"));
  expect(html.indexOf("sidebar-new-task")).toBeLessThan(html.indexOf("sidebar-scroll"));
  expect(html.slice(html.indexOf("sidebar-scroll"))).not.toContain("sidebar-new-task");
  expect(html).toContain("Loop");
  expect(html.split('class="sidebar-brand"')[1]?.split("</div>")[0]).not.toContain("<img");
  expect(html).not.toContain("More");

  expect(html).not.toContain("Sign in");
  expect(html).not.toContain("Model settings");
  expect(html).not.toContain("Language");
  client.clear();
});

test("dragging project headings reorders projects and restores the order after remount", async () => {
  const window = new Window({ url: "https://example.test" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("localStorage", window.localStorage);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const state = useWorkspace.getState();
  const language = i18n.language;
  const names = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"];
  const projects = names.map((name) => ({ id: name, name, cwd: "/example/" + name }));
  client.setQueryData(["projects"], projects);
  for (const project of projects) client.setQueryData(["sessions", project.id], []);
  client.setQueryData(["sessions", null], []);

  const mount = () =>
    render(
      <QueryClientProvider client={client}>
        <Sidebar />
      </QueryClientProvider>,
    );

  try {
    await i18n.changeLanguage("en");
    useWorkspace.setState({
      active: { id: "chat", workspaceId: "Alpha" },
      expanded: { Beta: false },
    });
    const ui = mount();
    const order = () =>
      [...document.querySelectorAll("[data-project-id]")].map((row) =>
        row.getAttribute("data-project-id"),
      );
    const heading = (name: string) => ui.getByRole("button", { name }).closest(".project-heading")!;
    const alpha = heading("Alpha");
    const beta = heading("Beta");
    const betaProject = beta.closest(".project-item")!;
    let hit: Element | null = beta;
    vi.spyOn(document, "elementFromPoint").mockImplementation(() => hit);
    const pointer = (target: Element, type: string, clientY: number) =>
      fireEvent(
        target,
        new globalThis.window.PointerEvent(type, {
          bubbles: true,
          button: 0,
          clientY,
          isPrimary: true,
          pointerId: 1,
          pointerType: "mouse",
        }),
      );

    expect(order()).toEqual(names.slice(0, 5));
    expect(alpha.getAttribute("data-project-draggable")).toBe("true");
    expect(alpha.querySelectorAll("button")).toHaveLength(3);
    pointer(alpha, "pointerdown", 0);
    pointer(alpha, "pointermove", 2);
    expect(document.querySelector(".project-drag-preview")).toBeNull();
    pointer(alpha, "pointermove", 65);
    const preview = document.querySelector(".project-drag-preview");
    expect(preview?.textContent).toBe("Alpha");
    expect(alpha.getAttribute("data-dragged")).toBe("true");
    expect(betaProject.getAttribute("data-drop-side")).toBe("after");
    pointer(alpha, "pointercancel", 65);
    expect(document.querySelector(".project-drag-preview")).toBeNull();
    expect(alpha.getAttribute("data-dragged")).toBe("false");
    expect(betaProject.hasAttribute("data-drop-side")).toBe(false);
    expect(order()).toEqual(names.slice(0, 5));

    pointer(alpha, "pointerdown", 0);
    pointer(alpha, "pointermove", 45);
    pointer(alpha, "pointerup", 45);
    expect(document.querySelector(".project-drag-preview")).toBeNull();
    expect(order()).toEqual(["Beta", "Alpha", "Gamma", "Delta", "Epsilon"]);
    expect(betaProject.hasAttribute("data-drop-side")).toBe(false);
    const toggle = ui.getByRole("button", { name: "Beta" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    pointer(toggle, "pointerdown", 45);
    pointer(toggle, "pointerup", 45);
    fireEvent.click(toggle, { detail: 1 });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(useWorkspace.getState().active).toEqual({ id: "chat", workspaceId: "Alpha" });

    fireEvent.click(ui.getByRole("button", { name: "Show more projects" }));
    const zetaHeading = heading("Zeta");
    hit = betaProject.querySelector(".project-content");
    pointer(zetaHeading, "pointerdown", 200);
    pointer(zetaHeading, "pointermove", 80);
    expect(betaProject.getAttribute("data-drop-side")).toBe("before");
    pointer(zetaHeading, "pointerup", 80);
    expect(order()).toEqual(["Zeta", "Beta", "Alpha", "Gamma", "Delta", "Epsilon"]);

    const zeta = ui.getByRole("button", { name: "Zeta" });
    zeta.focus();
    fireEvent.keyDown(zeta, { key: "ArrowDown", altKey: true });
    expect(document.activeElement).toBe(zeta);
    expect(order()).toEqual(["Beta", "Zeta", "Alpha", "Gamma", "Delta", "Epsilon"]);

    ui.unmount();
    client.setQueryData(["sessions", "New"], []);
    client.setQueryData(
      ["projects"],
      [...projects.slice(1), { id: "New", name: "New", cwd: "/example/new" }],
    );
    const restored = mount();
    fireEvent.click(restored.getByRole("button", { name: "Show more projects" }));
    expect(order()).toEqual(["Beta", "Zeta", "Gamma", "Delta", "Epsilon", "New"]);
  } finally {
    cleanup();
    client.clear();
    useWorkspace.setState(state, true);
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test.each(["new", "existing", "failure"])(
  "adding a folder reveals its expanded node without creating a chat: %s",
  async (scenario) => {
    const window = new Window();
    const previous = {
      window: globalThis.window,
      document: globalThis.document,
      fetch: globalThis.fetch,
    };
    const state = useWorkspace.getState();
    const language = i18n.language;
    Object.assign(globalThis, { window, document: window.document });
    const { render, fireEvent, act, waitFor, cleanup, within } = await import(
      "@testing-library/react/pure"
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    const project: Project = { id: "added", name: "Example", cwd: "/example" };
    const projects: Project[] = [{ id: "other", name: "Other", cwd: "/other" }];
    if (scenario === "existing") projects.push(project);
    client.setQueryData(["projects"], projects);
    client.setQueryData(["sessions", project.id], []);
    const writes: { url: string; body: unknown }[] = [];
    const scrolled: string[] = [];
    window.HTMLElement.prototype.scrollIntoView = function () {
      scrolled.push(this.getAttribute("data-project-id") ?? "");
    };
    let finishSave!: (response: Response) => void;
    let finishRefresh!: (response: Response) => void;
    const saving = new Promise<Response>((resolve) => {
      finishSave = resolve;
    });
    const refreshing = new Promise<Response>((resolve) => {
      finishRefresh = resolve;
    });
    globalThis.fetch = (async (url, init) => {
      if (String(url) === "/api/directories/pick") return Response.json({ path: project.cwd });
      if (init?.method === "POST") {
        writes.push({ url: String(url), body: JSON.parse(String(init.body)) });
        return saving;
      }
      if (String(url) === "/api/workspaces") return refreshing;
      return Response.json([]);
    }) as typeof fetch;
    try {
      await i18n.changeLanguage("en");
      useWorkspace.setState({
        active: { id: "selected", workspaceId: "other" },
        expanded: { other: false, added: false },
      });
      const ui = render(
        <QueryClientProvider client={client}>
          <Sidebar />
        </QueryClientProvider>,
      );
      const group = ui.getByRole("button", { name: "Expand or collapse projects" });
      fireEvent.click(group);
      fireEvent.click(ui.getByRole("button", { name: "Add project" }));
      const dialog = within(await ui.findByRole("dialog", { name: "Create project" }));
      await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Add" })));
      const input = dialog.getByRole("textbox") as HTMLInputElement;
      expect(input.value).toBe("");
      expect(dialog.getByText("example")).toBeTruthy();
      fireEvent.click(dialog.getByRole("button", { name: "Create project" }));
      await waitFor(() => expect(writes).toHaveLength(1));
      await waitFor(() =>
        expect(dialog.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true),
      );
      await act(async () => {
        finishSave(
          scenario === "failure"
            ? Response.json({ code: "directory_unreadable" }, { status: 400 })
            : Response.json(project),
        );
      });
      if (scenario === "failure") {
        await waitFor(() => expect(dialog.getByRole("alert")).toBeTruthy());
        expect(input.value).toBe("");
        expect(dialog.getByText("example")).toBeTruthy();
        expect(group.getAttribute("aria-expanded")).toBe("false");
        expect(scrolled).toEqual([]);
        expect(client.getQueryData<Project[]>(["projects"])).toEqual(projects);
      } else {
        // A slow list refresh must not delay revealing the confirmed project.
        await waitFor(() => expect(ui.queryByRole("dialog")).toBeNull());
        const folder = ui.getByRole("button", { name: project.name });
        expect(group.getAttribute("aria-expanded")).toBe("true");
        expect(folder.getAttribute("aria-expanded")).toBe("true");
        expect(document.activeElement).toBe(folder);
        expect(scrolled).toEqual([project.id]);
        expect(
          within(folder.closest(".project-item") as HTMLElement).getByText("No chats"),
        ).toBeTruthy();
        expect(ui.getAllByRole("button", { name: project.name })).toHaveLength(1);
        expect(ui.getByRole("button", { name: "Other" }).getAttribute("aria-expanded")).toBe(
          "false",
        );
      }
      expect(writes).toEqual([{ url: "/api/workspaces", body: { path: project.cwd } }]);
      expect(useWorkspace.getState().active).toEqual({ id: "selected", workspaceId: "other" });
    } finally {
      finishSave(Response.json(project));
      finishRefresh(Response.json([...projects.filter((item) => item.id !== project.id), project]));
      cleanup();
      client.clear();
      useWorkspace.setState(state, true);
      await i18n.changeLanguage(language);
      Object.assign(globalThis, previous);
      await window.happyDOM.close();
    }
  },
);

test("pin actions move sessions above Projects without selecting them and work while Projects is collapsed", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  const workspace = useWorkspace.getState();
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, act, waitFor, cleanup, within } = await import(
    "@testing-library/react/pure"
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const project: Project = { id: "p", name: "Example project", cwd: "/example" };
  let sessions: SessionSummary[] = Array.from({ length: 7 }, (_, index) => ({
    id: "s" + index,
    workspaceId: "p",
    title: "Chat " + index,
    messageCount: 2,
    userMessageCount: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  }));
  client.setQueryData(["projects"], [project]);
  client.setQueryData(["sessions", "p"], sessions);
  let requests = 0;
  globalThis.fetch = (async (url, init) => {
    if (String(url) === "/api/sessions/s1/unread" && init?.method === "PUT") {
      expect(JSON.parse(String(init.body))).toEqual({ workspaceId: "p" });
      sessions = sessions.map((item) => (item.id === "s1" ? { ...item, unread: true } : item));
      return Response.json({ unread: true });
    }
    if (String(url) === "/api/sessions/s1/read" && init?.method === "PUT") {
      expect(JSON.parse(String(init.body))).toEqual({ workspaceId: "p", messageCount: 2 });
      sessions = sessions.map((item) => (item.id === "s1" ? { ...item, unread: false } : item));
      return Response.json({ read: true });
    }
    if (init?.method === "PUT") {
      requests++;
      const body = JSON.parse(String(init.body));
      const session = sessions.find(
        (session) => String(url) === "/api/sessions/" + session.id + "/pin",
      )!;
      const pinnedAt = body.pinned ? new Date(1000 + requests).toISOString() : undefined;
      sessions = sessions.map((item) => (item.id === session.id ? { ...item, pinnedAt } : item));
      return Response.json({ pinnedAt: pinnedAt ?? null });
    }
    if (String(url) === "/api/sessions?scope=project-sidebar")
      return Response.json({ pinned: sessions.filter((session) => session.pinnedAt), unread: [] });
    return Response.json(sessions);
  }) as typeof fetch;
  try {
    useWorkspace.setState({ expanded: { p: true }, active: { id: "other", workspaceId: "p" } });
    const ui = render(
      <QueryClientProvider client={client}>
        <Sidebar />
      </QueryClientProvider>,
    );
    expect(ui.queryByRole("heading", { name: "Pinned" })).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Pin Chat 0" }));
    await waitFor(() => expect(ui.getByRole("region", { name: "Pinned" })).toBeTruthy());
    const pinned = within(ui.getByRole("region", { name: "Pinned" }));
    expect(pinned.getByRole("button", { name: "Chat 0" })).toBeTruthy();
    expect(ui.getAllByRole("button", { name: "Chat 0" })).toHaveLength(1);
    // Moving an item out of a project reveals the next item within its five-row limit.
    expect(ui.getByRole("button", { name: "Chat 5" })).toBeTruthy();
    expect(ui.queryByRole("button", { name: "Chat 6" })).toBeNull();
    fireEvent.contextMenu(ui.getByRole("button", { name: "Chat 1" }));
    fireEvent.click(ui.getByRole("menuitem", { name: "Pin" }));
    await waitFor(() =>
      expect(
        Array.from(
          ui.container.querySelectorAll(".pinned-sessions .session-list-title"),
          (item) => item.textContent,
        ),
      ).toEqual(["Chat 1", "Chat 0"]),
    );
    expect(useWorkspace.getState().active?.id).toBe("other");
    fireEvent.click(ui.getByRole("button", { name: "Expand or collapse projects" }));
    expect(ui.queryByRole("button", { name: project.name })).toBeNull();
    expect(pinned.getByRole("button", { name: "Chat 0" })).toBeTruthy();
    fireEvent.contextMenu(pinned.getByTitle("Chat 1"));
    fireEvent.click(ui.getByRole("menuitem", { name: "Mark as unread" }));
    await waitFor(() =>
      expect(within(pinned.getByTitle("Chat 1")).getByRole("img", { name: "Unread" })).toBeTruthy(),
    );
    await waitFor(() =>
      expect(
        (pinned.getByRole("button", { name: "Unpin Chat 1" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.contextMenu(pinned.getByTitle("Chat 1"));
    fireEvent.click(ui.getByRole("menuitem", { name: "Mark as read" }));
    await waitFor(() =>
      expect(within(pinned.getByTitle("Chat 1")).queryByRole("img", { name: "Unread" })).toBeNull(),
    );
    expect(useWorkspace.getState().active?.id).toBe("other");
    // Refresh the pins independently of the folder history.
    await act(async () => {
      sessions = sessions.map((session) =>
        session.id === "s0" ? { ...session, title: "Updated title", isGenerating: true } : session,
      );
      await client.invalidateQueries({ queryKey: ["project-sidebar"] });
    });
    await waitFor(() => expect(pinned.getByTitle("Updated title")).toBeTruthy());
    expect(pinned.getByRole("img", { name: "Looping..." })).toBeTruthy();
    fireEvent.click(pinned.getByRole("button", { name: "Unpin Updated title" }));
    await act(async () => {
      await sleep(30);
    });
    expect(useWorkspace.getState().active?.id).toBe("other");
    fireEvent.contextMenu(pinned.getByTitle("Chat 1"));
    fireEvent.click(ui.getByRole("menuitem", { name: "Unpin" }));
    await act(async () => {
      await sleep(30);
    });
    expect(ui.queryByRole("region", { name: "Pinned" })).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Expand or collapse projects" }));
    expect(ui.getByTitle("Updated title")).toBeTruthy();
    expect(requests).toBe(4);
  } finally {
    cleanup();
    client.clear();
    useWorkspace.setState(workspace, true);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("chat and project pagination remain distinct and reveal only their own items", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, staleTime: Infinity } },
  });
  const projects: Project[] = Array.from({ length: 6 }, (_, index) => ({
    id: "project-" + index,
    name: "Project " + index,
    cwd: "/example",
  }));
  client.setQueryData(["projects"], projects);
  client.setQueryData(["sessions", null], []);
  for (const [index, project] of projects.entries()) {
    const sessions: SessionSummary[] = Array.from({ length: index === 4 ? 16 : 0 }, (_, i) => ({
      id: "chat-" + i,
      workspaceId: project.id,
      title: "Chat " + i,
      messageCount: 2,
      userMessageCount: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    }));
    client.setQueryData(["sessions", project.id], sessions);
  }
  const state = useWorkspace.getState();
  useWorkspace.setState({ expanded: { "project-0": true, "project-4": true } });
  try {
    const ui = render(
      <QueryClientProvider client={client}>
        <Sidebar />
      </QueryClientProvider>,
    );
    expect(ui.container.querySelectorAll(".project-item")).toHaveLength(5);
    expect(ui.container.querySelectorAll(".session-item")).toHaveLength(5);
    fireEvent.click(ui.getByRole("button", { name: "Show more" }));
    expect(ui.container.querySelectorAll(".session-item")).toHaveLength(15);
    expect(ui.container.querySelectorAll(".project-item")).toHaveLength(5);
    expect(ui.getByRole("button", { name: "Show more" })).toBeTruthy();
    fireEvent.click(ui.getByRole("button", { name: "Show more projects" }));
    expect(ui.container.querySelectorAll(".project-item")).toHaveLength(6);
    expect(ui.container.querySelectorAll(".session-item")).toHaveLength(15);
    expect(ui.queryByRole("button", { name: "Show more projects" })).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Show more" }));
    expect(ui.container.querySelectorAll(".session-item")).toHaveLength(16);
    expect(ui.queryByRole("button", { name: "Show more" })).toBeNull();
    const child = ui.getByRole("button", { name: "Project 0" });
    fireEvent.click(child);
    const childStates = { ...useWorkspace.getState().expanded };
    const parent = ui.getByRole("button", { name: "Expand or collapse projects" });
    fireEvent.click(parent);
    expect(ui.queryByRole("button", { name: "Project 0" })).toBeNull();
    expect(useWorkspace.getState().expanded).toEqual(childStates);
    const scroll = ui.container.querySelector<HTMLElement>(".sidebar-scroll")!;
    let scrollEvents = 0;
    scroll.addEventListener("scroll", () => scrollEvents++);
    const position = scroll.scrollTop;
    fireEvent.click(parent);
    expect(scroll.scrollTop).toBe(position);
    expect(scrollEvents).toBe(0);
    expect(ui.getByRole("button", { name: "Project 0" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(ui.getByRole("button", { name: "Project 4" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(ui.container.querySelectorAll(".session-item")).toHaveLength(16);
    const parentLabel = ui.getByRole("button", { name: "Projects" });
    fireEvent.click(parentLabel);
    expect(ui.queryByRole("button", { name: "Project 0" })).toBeNull();
    expect(useWorkspace.getState().expanded).toEqual(childStates);
    fireEvent.click(parentLabel);
    expect(scroll.scrollTop).toBe(position);
    expect(scrollEvents).toBe(0);
    expect(ui.getByRole("button", { name: "Project 0" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(ui.getByRole("button", { name: "Project 4" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(useWorkspace.getState().expanded).toEqual(childStates);
    const expandedChild = ui.getByRole("button", { name: "Project 4" });
    fireEvent.click(expandedChild);
    fireEvent.click(expandedChild);
    expect(ui.container.querySelectorAll(".session-item")).toHaveLength(16);
  } finally {
    cleanup();
    useWorkspace.setState(state, true);
    client.clear();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("folders load history only when opened and restore saved choices on reload", async () => {
  const window = new Window({ url: "https://example.test" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("localStorage", window.localStorage);
  const state = useWorkspace.getState();
  const { render, fireEvent, cleanup, waitFor, act } = await import("@testing-library/react/pure");
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const calls: string[] = [];
  const projects = ["First", "Second"].map((name) => ({ id: name, name, cwd: "/example/" + name }));
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/sessions?scope=project-sidebar")
      return Response.json({ pinned: [], unread: [] });
    const id = new URL(url, "https://example.test").searchParams.get("workspaceId");
    if (!id) return Response.json([]);
    calls.push(id);
    return Response.json([
      { id: "chat-" + id, workspaceId: id, title: id + " chat", userMessageCount: 1 },
    ]);
  });
  const mount = () => {
    client.setQueryData(["projects"], projects);
    return render(
      <QueryClientProvider client={client}>
        <Sidebar />
      </QueryClientProvider>,
    );
  };
  try {
    useWorkspace.setState({ expanded: {} });
    const ui = mount();
    const first = ui.getByRole("button", { name: "First" });
    expect(first.getAttribute("aria-expanded")).toBe("false");
    expect(calls).toEqual([]);
    expect(ui.container.querySelector(".project-item .session-list")).toBeNull();
    fireEvent.click(first);
    await waitFor(() => expect(ui.getByTitle("First chat")).toBeTruthy());
    expect(calls).toEqual(["First"]);
    fireEvent.click(first);
    await act(async () => client.invalidateQueries({ queryKey: ["sessions", "First"] }));
    expect(calls).toEqual(["First"]);
    fireEvent.click(ui.getByRole("button", { name: "Second" }));
    await waitFor(() => expect(ui.getByTitle("Second chat")).toBeTruthy());
    ui.unmount();
    client.clear();
    const expanded = JSON.parse(window.localStorage.getItem("loop.web.expanded")!);
    expect(expanded).toEqual({ First: false, Second: true });
    useWorkspace.setState({ expanded });
    const restored = mount();
    expect(restored.getByRole("button", { name: "First" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(restored.getByRole("button", { name: "Second" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    await waitFor(() => expect(restored.getByTitle("Second chat")).toBeTruthy());
    expect(calls).toEqual(["First", "Second", "Second"]);
  } finally {
    try {
      await act(async () => {
        cleanup();
        await client.cancelQueries();
        client.clear();
      });
      await window.happyDOM.close();
      // React can still read window.event in a passive effect queued before unmount.
      await setImmediate();
    } finally {
      useWorkspace.setState(state, true);
      vi.unstubAllGlobals();
    }
  }
});

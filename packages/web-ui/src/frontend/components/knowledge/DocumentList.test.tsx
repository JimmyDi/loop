import { setImmediate } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { Window } from "happy-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { i18n } from "../../i18n/setup";
import { KnowledgePage } from "./KnowledgePage";

test("shows the setup icon only for an empty library without search models", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  vi.stubGlobal("fetch", async () =>
    Response.json({
      documents: [],
      models: { installed: false, phase: "idle", components: [] },
    }),
  );
  try {
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    const prompt = await ui.findByText(i18n.t("library.modelsRequired"));
    const viewport = prompt.closest(".knowledge-viewport");
    expect(viewport?.hasAttribute("data-setup")).toBe(true);
    expect(prompt.previousElementSibling?.matches('svg[aria-hidden="true"]')).toBe(true);
    fireEvent.change(ui.getByRole("searchbox"), { target: { value: "missing" } });
    await ui.findByText(i18n.t("library.missing"));
    expect(viewport?.hasAttribute("data-setup")).toBe(false);
    expect(ui.container.querySelector(".knowledge-empty svg")).toBeNull();
  } finally {
    cleanup();
    client.clear();
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("document actions copy links silently and require confirmation before deletion", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, act } = await import("@testing-library/react/pure");
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const client = new QueryClient();
  const language = i18n.language;
  try {
    await i18n.changeLanguage("en");
    vi.stubGlobal("fetch", async () =>
      Response.json({
        documents: [{ id: "one", name: "guide.md", size: 4, created: 1 }],
        limits: {
          uploadBytes: 1024 ** 3,
          documentBytes: 1048576,
          nameCharacters: 32,
          documents: 10,
        },
      }),
    );
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    fireEvent.contextMenu(await ui.findByText("guide.md"));
    expect(ui.getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
      "Open",
      "Copy link",
      "Rename",
      "Delete document",
    ]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    const copyLink = async () => {
      fireEvent.contextMenu(ui.getByText("guide.md"));
      await act(async () => {
        fireEvent.click(ui.getByRole("menuitem", { name: "Copy link" }));
      });
    };
    await copyLink();
    expect(writeText).toHaveBeenCalledWith("http://localhost/#knowledge=one");
    expect(ui.queryByRole("status")).toBeNull();
    expect(ui.queryByRole("alert")).toBeNull();
    writeText.mockRejectedValueOnce(new Error("Clipboard unavailable"));
    await copyLink();
    expect(ui.getByRole("alert").textContent).toBe(i18n.t("library.failed"));
    fireEvent.click(ui.getByRole("button", { name: "More actions" }));
    fireEvent.click(ui.getByRole("menuitem", { name: "Delete document" }));
    expect(ui.getByRole("dialog").textContent).toContain("All tasks lose search access");
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("requests server ordering and confirms batch deletion in page order", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, within } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
  const post = vi.fn();
  try {
    await i18n.changeLanguage("en");
    const documents = [
      { id: "two", name: "new.md", size: 4, created: 2 },
      { id: "one", name: "old.md", size: 4, created: 1 },
    ];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (init.body) {
        post(JSON.parse(String(init.body)));
        return Response.json({});
      }
      return Response.json({
        documents: post.mock.calls.length
          ? []
          : url.includes("order=asc")
            ? documents.toReversed()
            : documents,
        total: post.mock.calls.length ? 0 : documents.length,
        pageSize: 50,
        models: { installed: true, phase: "idle", components: [] },
        limits: {
          uploadBytes: 1024 ** 3,
          documentBytes: 1048576,
          nameCharacters: 32,
          documents: 10,
        },
      });
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    await ui.findByText("old.md");
    const table = within(ui.getByRole("table", { name: "Knowledge" }));
    const names = () =>
      table.getAllByRole("button", { name: /\.md$/ }).map((button) => button.textContent);
    expect(names()).toEqual(["new.md", "old.md"]);
    fireEvent.click(table.getByRole("button", { name: /Created/ }));
    await ui.findByText("old.md");
    expect(names()).toEqual(["old.md", "new.md"]);
    fireEvent.click(table.getByRole("checkbox", { name: "Select all on this page" }));
    const tools = within(ui.getByRole("group", { name: "Knowledge" }));
    fireEvent.click(tools.getByRole("button", { name: "Delete" }));
    const dialog = within(ui.getByRole("dialog"));
    expect(dialog.getByText(/Delete 2 document/)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Delete document" }));
    await ui.findByText("Create or upload your first document");
    expect(ui.container.querySelector(".knowledge-empty svg")).toBeNull();
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ action: "remove", ids: ["one", "two"] }),
    );
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("resizes each knowledge column independently and restores widths without sorting", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("localStorage", window.localStorage);
  const { render, cleanup, fireEvent } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
  try {
    await i18n.changeLanguage("en");
    vi.stubGlobal("fetch", async () =>
      Response.json({
        documents: [],
        total: 0,
        pageSize: 50,
        models: { installed: true, phase: "idle", components: [] },
      }),
    );
    const page = () =>
      render(
        <QueryClientProvider client={client}>
          <KnowledgePage />
        </QueryClientProvider>,
      );
    const ui = page();
    await ui.findByText("Create or upload your first document");
    const table = ui.getByRole("table");
    const handles = ui.getAllByRole("separator");
    expect(handles).toHaveLength(4);
    const keys = ["name", "status", "created", "size"];
    const widths = handles.map((handle) => Number(handle.getAttribute("aria-valuenow")));
    for (const [index, handle] of handles.entries()) {
      handle.setPointerCapture = vi.fn();
      handle.hasPointerCapture = () => true;
      fireEvent.pointerDown(handle, { button: 0, isPrimary: true, pointerId: 1, clientX: 100 });
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 140 });
      fireEvent.lostPointerCapture(handle, { pointerId: 1 });
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: 170 });
      expect(table.style.getPropertyValue("--knowledge-" + keys[index])).toBe(
        widths[index] + 40 + "px",
      );
    }
    expect(table.querySelector("th[aria-sort]")?.getAttribute("aria-sort")).toBe("descending");
    fireEvent.keyDown(handles[0], { key: "ArrowLeft" });
    fireEvent.keyDown(handles[1], { key: "Home" });
    expect(handles[1].getAttribute("aria-valuenow")).toBe(handles[1].getAttribute("aria-valuemin"));
    ui.unmount();
    const restored = page();
    const name = restored.getByRole("separator", { name: "Resize Name column" });
    expect(name.getAttribute("aria-valuenow")).toBe(String(widths[0] + 30));
    expect(window.localStorage.getItem("loop.web.artifactColumnWidths")).toBeNull();
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("closes an open document menu when indexing fails", async () => {
  const win = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { render, fireEvent, cleanup, waitFor, act } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  let failed = false;
  try {
    vi.stubGlobal("fetch", async () =>
      Response.json({
        documents: [
          {
            id: "one",
            name: "note.pdf",
            size: 4,
            created: 1,
            ready: false,
            embedding: { done: 0, total: 1, failed },
          },
        ],
        total: 1,
        pageSize: 50,
        models: { installed: true, phase: "idle", components: [] },
      }),
    );
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    fireEvent.contextMenu(await ui.findByText("note.pdf"));
    expect(ui.getByRole("menu")).toBeTruthy();
    failed = true;
    await act(async () => client.invalidateQueries({ queryKey: ["library"] }));
    await waitFor(() => expect(ui.queryByText("note.pdf")).toBeNull());
    expect(ui.queryByRole("menu")).toBeNull();
    expect(ui.queryByRole("navigation")).toBeNull();
    expect(ui.getByText(i18n.t("library.start"))).toBeTruthy();
  } finally {
    cleanup();
    client.clear();
    await setImmediate();
    vi.unstubAllGlobals();
    await win.happyDOM.close();
  }
});

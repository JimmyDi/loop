import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import { i18n } from "../../i18n/setup";
import { KnowledgePage } from "./KnowledgePage";

test("renders a window of rows, selects a page and returns after deleting the last page", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, within, waitFor } = await import(
    "@testing-library/react/pure"
  );
  const client = new QueryClient();
  const language = i18n.language;
  const names = [
    "Note 0",
    "test.PDF",
    "guide.md",
    "file.DOCX",
    "data.xlsx",
    "deck.pptx",
    "note.txt",
  ];
  const rows = Array.from({ length: 51 }, (_, i) => ({
    id: String(i),
    name: names[i] ?? "Note " + i,
    size: 1,
    created: 100 - i,
    ready: true,
  }));
  const requests: string[] = [];
  try {
    await i18n.changeLanguage("en");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (init.body) {
        expect(JSON.parse(String(init.body))).toMatchObject({ action: "remove", ids: ["50"] });
        rows.pop();
        return Response.json({});
      }
      requests.push(url);
      const cursor = new URL(url, window.location.href).searchParams.get("cursor");
      return Response.json({
        documents: cursor ? rows.slice(50) : rows.slice(0, 50),
        limits: {
          uploadBytes: 1024 ** 3,
          documentBytes: 1048576,
          nameCharacters: 32,
          documents: 500,
        },
        total: rows.length,
        pageSize: 50,
        nextCursor: !cursor && rows.length > 50 ? "51:2" : undefined,
      });
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    await ui.findByText("Note 0");
    expect(
      Array.from(ui.container.querySelectorAll(".knowledge-name .file-type-icon"), (icon) =>
        icon.getAttribute("data-type"),
      ).slice(0, names.length),
    ).toEqual(["file", "pdf", "markdown", "word", "spreadsheet", "presentation", "document"]);
    const nav = within(ui.getByRole("navigation", { name: "Document pages" }));
    const next = nav.getByRole("button", { name: "Next page" });
    const previous = nav.getByRole("button", { name: "Previous page" });
    expect(previous.hasAttribute("disabled")).toBe(true);
    expect(nav.getByText("Page 1 of 2")).toBeTruthy();
    const table = ui.getByRole("table");
    const viewport = table.parentElement!;
    Object.defineProperty(viewport, "clientHeight", { value: 300 });
    const body = table.querySelector("tbody")!;
    body.getBoundingClientRect = () => new window.DOMRect(0, -viewport.scrollTop, 800, 3000);
    expect(body.querySelectorAll("[data-row-key]").length).toBeLessThan(20);
    expect(ui.queryByText("Note 49")).toBeNull();
    fireEvent.click(ui.getByRole("checkbox", { name: "Select all on this page" }));
    expect(ui.getByText("50 selected")).toBeTruthy();
    viewport.scrollTop = 2700;
    fireEvent.scroll(viewport);
    expect(ui.queryByText("Note 0")).toBeNull();
    expect((ui.getByRole("checkbox", { name: "Note 49" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(next);
    expect(table.getAttribute("aria-busy")).toBe("true");
    expect(table.querySelector("tbody[inert] [data-row-key]")).toBeTruthy();
    expect(next.hasAttribute("disabled")).toBe(true);
    await ui.findByText("Note 50");
    expect(table.querySelector("tbody[inert]")).toBeNull();
    expect(requests.at(-1)).toBe("/api/knowledge?cursor=51%3A2");
    expect(viewport.scrollTop).toBe(0);
    expect(ui.getByText("0 selected")).toBeTruthy();
    expect(ui.getByRole("button", { name: "Add" }).hasAttribute("disabled")).toBe(true);
    expect(ui.getByRole("button", { name: "Delete" }).hasAttribute("disabled")).toBe(true);
    expect(next.hasAttribute("disabled")).toBe(true);
    fireEvent.click(previous);
    await ui.findByText("Note 0");
    expect(requests.at(-1)).toBe("/api/knowledge");
    fireEvent.click(next);
    fireEvent.click(await ui.findByRole("checkbox", { name: "Note 50" }));
    fireEvent.click(ui.getByRole("button", { name: "Delete" }));
    fireEvent.click(
      within(ui.getByRole("dialog")).getByRole("button", { name: "Delete document" }),
    );
    await waitFor(() => expect(ui.getByText("Page 1 of 1")).toBeTruthy());
    expect(ui.getByText("Note 0")).toBeTruthy();
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("opens the exact failed row after a page turn and replaces the report on retry", async () => {
  const win = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { render, cleanup, fireEvent, waitFor, within } = await import(
    "@testing-library/react/pure"
  );
  const client = new QueryClient();
  const make = () => ({
    created: Date.now(),
    traceId: crypto.randomUUID(),
    module: "knowledge",
    result: "failed",
    revision: "current",
    stage: "embedding",
    type: "txt",
    client: "web",
    code: "invalid_embeddings",
  });
  const first = make(),
    second = make(),
    retry = make(),
    immediate = make();
  let retried = false;
  const embedding = { done: 0, total: 1, failed: true };
  const generation = crypto.randomUUID();
  const calls: unknown[] = [];
  try {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.endsWith("/diagnostics/current")) {
        const query = JSON.parse(String(init.body));
        calls.push(query);
        return Response.json(query.expected ? retry : query.documentId === "b" ? second : first);
      }
      if (init.body) {
        if (retried)
          return Response.json(
            { code: "operation_failed", diagnostic: immediate },
            { status: 500 },
          );
        retried = true;
        return Response.json({
          ready: false,
          embedding,
          attempt: { traceId: retry.traceId, generation },
        });
      }
      const next = url.includes("cursor=");
      return Response.json({
        documents: [
          { id: next ? "b" : "a", name: "same.txt", size: 1, created: 1, ready: false, embedding },
        ],
        models: { installed: true, components: [], phase: "idle" },
        limits: { uploadBytes: 100, documentBytes: 100, documents: 10, nameCharacters: 50 },
        total: 2,
        pageSize: 1,
        nextCursor: next ? undefined : "page",
      });
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    fireEvent.click(await ui.findByRole("button", { name: "Next page" }));
    await ui.findByText("Page 2 of 2");
    await waitFor(() => expect(ui.container.querySelector("[data-row-key=b]")).toBeTruthy());
    const trigger = ui.getByRole("button", { name: "Details" });
    fireEvent.click(trigger);
    const report = () => ui.container.querySelector("dialog dl")?.textContent;
    const expand = async () => {
      const toggle = await waitFor(() =>
        within(ui.getByRole("dialog")).getByRole("button", { name: "Details", expanded: false }),
      );
      fireEvent.click(toggle);
    };
    await expand();
    await waitFor(() => expect(report()).toContain(second.traceId));
    expect(report()).not.toContain(first.traceId);
    fireEvent.click(ui.getByRole("button", { name: "Confirm" }));
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    await expand();
    await waitFor(() => expect(report()).toContain(second.traceId));
    fireEvent.click(ui.getByRole("button", { name: i18n.t("retry") }));
    await expand();
    await waitFor(() => expect(report()).toContain(retry.traceId));
    expect(calls.at(-1)).toEqual({
      documentId: "b",
      expected: { traceId: retry.traceId, generation },
    });
    expect(report()).not.toContain(generation);
    fireEvent.click(ui.getByRole("button", { name: i18n.t("retry") }));
    await expand();
    await waitFor(() => expect(report()).toContain(immediate.traceId));
    fireEvent.click(ui.getByRole("button", { name: i18n.t("copy") }));
    await ui.findByText(i18n.t("diag.expired"));
    expect(calls.at(-1)).toEqual({ documentId: "b", expected: { traceId: immediate.traceId } });
    expect(report()).toBeUndefined();
  } finally {
    cleanup();
    client.clear();
    await setImmediate();
    await win.happyDOM.close();
    vi.unstubAllGlobals();
  }
});

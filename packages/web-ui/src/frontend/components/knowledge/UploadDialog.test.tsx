import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import "../../i18n/library";
import { UploadDialog } from "./UploadDialog";

test("shows pending files alongside the active import and stops the animation on completion", () => {
  const render = (done: boolean) =>
    renderToStaticMarkup(
      <UploadDialog
        close={vi.fn()}
        describe={String}
        batch={{
          phase: done ? "done" : "processing",
          cancel: vi.fn(),
          entries: [
            {
              name: "first.pdf",
              state: done ? "success" : "active",
              progress: { page: 2, total: 4 },
            },
            { name: "second.pdf", state: done ? "failed" : "waiting", error: "reason" },
          ],
        }}
      />,
    );
  const html = render(false);
  expect(html).toContain('role="progressbar"');
  expect(html).toContain("second.pdf");
  expect(html).toContain('data-state="loading"');
  expect(html).toContain('class="import-progress"');
  expect(html).not.toContain('class="import-summary"');
  const complete = render(true);
  expect(complete).toContain('class="import-summary"');
  expect(complete).toContain('class="import-failures"');
  expect(complete).not.toContain('role="progressbar"');
  expect(complete).toContain('data-state="completed"');
  expect(complete).toContain('class="import-error">reason');
});

test("limits the viewport to five rows and windows large batches through the final file", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    const entries = Array.from({ length: 10000 }, (_, i) => ({
      name: i + ".pdf",
      state: "failed" as const,
      error: "reason",
    }));
    const ui = render(
      <UploadDialog
        batch={{ entries, phase: "done", cancel: vi.fn() }}
        close={vi.fn()}
        describe={String}
      />,
    );
    const list = ui.getByRole("list");
    const viewport = list.parentElement!;
    const height = parseFloat((list.firstElementChild as HTMLElement).style.height);
    expect(viewport.style.maxHeight).toBe(5 * height + "px");
    expect(list.childElementCount).toBeLessThanOrEqual(9);
    expect(ui.getByText("0.pdf").nextElementSibling?.textContent).toBe("reason");
    viewport.scrollTop = (entries.length - 5) * height;
    fireEvent.scroll(viewport);
    expect(ui.queryByRole("tooltip")).toBeNull();
    expect(ui.queryByText("0.pdf")).toBeNull();
    expect(ui.getByText("9999.pdf").closest("li")?.getAttribute("aria-posinset")).toBe("10000");
    expect(list.childElementCount).toBeLessThanOrEqual(9);
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("opens the clicked failure by trace and restores keyboard focus", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    const entries = [1, 2].map(() => ({
      name: "same.txt",
      state: "failed" as const,
      diagnostic: {
        created: Date.now(),
        traceId: crypto.randomUUID(),
        stage: "parse" as const,
        module: "knowledge" as const,
        client: "web",
        result: "failed" as const,
        type: "txt",
      },
    }));
    const ui = render(
      <UploadDialog
        batch={{ phase: "done", cancel: vi.fn(), entries }}
        describe={String}
        close={vi.fn()}
      />,
    );
    vi.stubGlobal("fetch", async () => Response.json(entries.map((entry) => entry.diagnostic)));
    fireEvent.click(ui.container.querySelectorAll("li button")[1]!);
    fireEvent.click(ui.getByRole("button", { name: "Details" }));
    expect(ui.container.querySelector("dl")?.textContent).toContain(entries[1]!.diagnostic.traceId);
    fireEvent.click(ui.container.querySelectorAll("li button")[0]!);
    expect(ui.queryByRole("button", { name: "Copy" })).toBeNull();
    expect(ui.container.textContent).not.toContain(entries[1]!.diagnostic.traceId);
    ui.unmount();
    expect(document.activeElement).toBe(trigger);
  } finally {
    cleanup();
    await win.happyDOM.close();
    vi.unstubAllGlobals();
  }
});

test("saved documents with failed indexing do not count as failed uploads", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { render, cleanup } = await import("@testing-library/react/pure");
  try {
    const entry = {
      id: "synthetic",
      name: "item.txt",
      state: "failed" as const,
      retryIndex: vi.fn(),
    };
    const ui = render(
      <UploadDialog
        batch={{ phase: "done", cancel: vi.fn(), entries: [entry] }}
        describe={String}
        close={vi.fn()}
      />,
    );
    expect(ui.getByRole("status").textContent).toContain("1 indexing failure");
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await win.happyDOM.close();
  }
});

test("shows one PDF error and reveals the report and copy action only on demand", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const diagnostic = {
    revision: crypto.randomUUID(),
    traceId: crypto.randomUUID(),
    created: Date.now(),
    stage: "parse",
    module: "knowledge",
    client: "web",
    result: "failed",
    type: "pdf",
    code: "InvalidPDFException",
  } as const;
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { userAgent: "test", clipboard: { writeText } });
  vi.stubGlobal("fetch", async () => Response.json([diagnostic]));
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    const entry = {
      name: "sample.pdf",
      state: "failed",
      error: new Error("format"),
      diagnostic,
    } as const;
    const ui = render(
      <UploadDialog
        batch={{ phase: "done", cancel: vi.fn(), entries: [entry] }}
        describe={String}
        close={vi.fn()}
      />,
    );
    expect(ui.getAllByText(/The PDF structure is invalid/)).toHaveLength(1);
    expect(ui.container.textContent).not.toContain(diagnostic.code);
    expect(ui.container.textContent).not.toContain("512");
    expect(ui.container.querySelector("dl")).toBeNull();
    expect(ui.queryByRole("button", { name: /Copy/ })).toBeNull();
    const toggle = ui.getByRole("button", { name: "Details", expanded: false });
    fireEvent.click(toggle);
    expect(ui.container.querySelector("dl")?.textContent).toContain(diagnostic.code);
    fireEvent.click(ui.getByRole("button", { name: "Copy" }));
    await ui.findByText("Copied");
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(diagnostic.traceId));
    fireEvent.click(ui.getByRole("button", { name: "Hide details", expanded: true }));
    expect(ui.container.textContent).not.toContain(diagnostic.code);
    expect(ui.queryByText("Copied")).toBeNull();
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await win.happyDOM.close();
  }
});

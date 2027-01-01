import { setImmediate } from "node:timers/promises";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import "../../i18n/library";
import { UploadDialog } from "./UploadDialog";

const cleanupDialog = async (win: Window, cleanup: () => void) => {
  try {
    cleanup();
    // React can still read window in a scheduled passive effect after unmount.
    await setImmediate();
  } finally {
    vi.unstubAllGlobals();
    await win.happyDOM.close();
  }
};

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
      file: new File(["test"], "same.txt"),
      state: "failed" as const,
      diagnostic: {
        revision: crypto.randomUUID(),
        created: Date.now(),
        traceId: crypto.randomUUID(),
        stage: "parse" as const,
        module: "knowledge" as const,
        client: "web",
        result: "failed" as const,
        type: "txt",
      },
    }));
    const retry = vi.fn();
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { userAgent: "test", clipboard: { writeText } });
    const ui = render(
      <UploadDialog
        batch={{ phase: "done", cancel: vi.fn(), entries }}
        describe={String}
        close={vi.fn()}
        retry={retry}
      />,
    );
    vi.stubGlobal("fetch", async () => Response.json(entries.map((entry) => entry.diagnostic)));
    expect(ui.queryByRole("combobox")).toBeNull();
    expect(ui.queryByRole("button", { name: "Details" })).toBeNull();
    expect(ui.queryByRole("button", { name: "Retry" })).toBeNull();
    const toggles = ui.getAllByRole("button", { name: /same[.]txt/, expanded: false });
    expect(toggles).toHaveLength(2);
    const [first, second] = ui.getAllByRole("listitem");
    fireEvent.click(toggles[1]!);
    expect(second?.querySelector("dl")?.textContent).toContain(entries[1]!.diagnostic.traceId);
    expect(first?.querySelector("dl")).toBeNull();
    const copy = ui.getByRole("button", { name: "Copy" });
    expect(copy.closest("li")).toBe(second);
    fireEvent.click(copy);
    await ui.findByText("Copied");
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(entries[1]!.diagnostic.traceId));
    fireEvent.click(ui.getByRole("button", { name: "Retry" }));
    expect(retry.mock.calls[0]![0]).toBe(entries[1]!.file);
    fireEvent.click(toggles[0]!);
    expect(first?.querySelector("dl")?.textContent).toContain(entries[0]!.diagnostic.traceId);
    expect(ui.container.textContent).not.toContain(entries[1]!.diagnostic.traceId);
    expect(ui.getByRole("button", { name: "Copy" }).closest("li")).toBe(first);
    fireEvent.click(toggles[0]!);
    expect(ui.queryByRole("button", { name: "Copy" })).toBeNull();
    ui.unmount();
    expect(document.activeElement).toBe(trigger);
  } finally {
    await cleanupDialog(win, cleanup);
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
    await cleanupDialog(win, cleanup);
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
    const toggle = ui.getByRole("button", { name: /sample[.]pdf/, expanded: false });
    expect(toggle.contains(ui.getByText(/The PDF structure is invalid/))).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-controls")).toBe(
      ui.container.querySelector("dl")?.closest("[id]")?.id,
    );
    expect(ui.container.querySelector("dl")?.textContent).toContain(diagnostic.code);
    fireEvent.click(ui.getByRole("button", { name: "Copy" }));
    await ui.findByText("Copied");
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(diagnostic.traceId));
    fireEvent.click(ui.getByRole("button", { name: /sample[.]pdf/, expanded: true }));
    expect(ui.container.textContent).not.toContain(diagnostic.code);
    expect(ui.queryByText("Copied")).toBeNull();
  } finally {
    await cleanupDialog(win, cleanup);
  }
});

test("clearing diagnostics also revokes the reports of collapsed files", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { render, cleanup, fireEvent, act, waitFor } = await import("@testing-library/react/pure");
  const { announceClear, wasCleared } = await import("../../lib/diagnosticCheck");
  const entries = ["first", "second"].map((name) => ({
    name,
    state: "failed" as const,
    diagnostic: {
      revision: crypto.randomUUID(),
      traceId: crypto.randomUUID(),
      created: Date.now(),
      stage: "parse",
      module: "knowledge",
      client: "web",
      result: "failed",
      type: "txt",
    } as const,
  }));
  try {
    const ui = render(
      <UploadDialog
        batch={{ phase: "done", entries, cancel: vi.fn() }}
        describe={String}
        close={vi.fn()}
      />,
    );
    await act(async () => announceClear());
    await waitFor(() => expect(wasCleared(entries[0]!.diagnostic)).toBe(true));
    expect(wasCleared(entries[1]!.diagnostic)).toBe(true);
    fireEvent.click(ui.getByText("second"));
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { userAgent: "test", clipboard: { writeText } });
    expect(ui.container.textContent).not.toContain(entries[1]!.diagnostic.traceId);
    fireEvent.click(ui.getByRole("button", { name: "Copy" }));
    await ui.findByText("Copied");
    const summary = writeText.mock.calls[0]![0];
    expect(summary).toContain("Diagnostics unavailable or expired.");
    expect(summary).not.toContain(entries[1]!.diagnostic.traceId);
  } finally {
    await cleanupDialog(win, cleanup);
  }
});

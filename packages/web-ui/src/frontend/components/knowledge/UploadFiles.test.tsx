import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";
import "../../i18n/library";
import { UploadFiles } from "./UploadFiles";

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
    const ui = render(<UploadFiles entries={entries} done describe={String} />);
    const list = ui.getByRole("list");
    const viewport = list.parentElement!;
    const first = list.firstElementChild as HTMLElement;
    const height = parseFloat(first.style.minHeight);
    Object.defineProperty(viewport, "clientHeight", { value: 5 * height });
    list.getBoundingClientRect = () =>
      new window.DOMRect(0, -viewport.scrollTop, 480, entries.length * height);
    fireEvent.scroll(viewport);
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

test("keeps a short batch mounted so wrapping errors don't shift the scrollbar", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const entries = Array.from({ length: 13 }, (_, i) => ({
    name: i + ".pdf",
    state: "failed" as const,
    error: "A two-line message on narrow displays",
  }));
  try {
    const ui = render(<UploadFiles entries={entries} done describe={String} />);
    const viewport = ui.getByRole("list").parentElement!;
    Object.defineProperty(viewport, "clientHeight", { value: 180 });
    fireEvent.scroll(viewport);
    expect(ui.getAllByRole("listitem")).toHaveLength(entries.length);
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await win.happyDOM.close();
  }
});

test.each([true, false])(
  "expands an expired failure and copies only its summary (has record %s)",
  async (hasRecord) => {
    const win = new Window();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", win.document);
    const writeText = vi.fn();
    const fetch = vi.fn();
    vi.stubGlobal("navigator", { userAgent: "test", clipboard: { writeText } });
    vi.stubGlobal("fetch", fetch);
    const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
    const diagnostic = {
      traceId: crypto.randomUUID(),
      created: Date.now() - 8 * 86400000,
      module: "knowledge",
      stage: "parse",
      result: "failed",
      client: "web",
      type: "pdf",
      code: "InvalidPDFException",
    } as const;
    const entry = {
      name: "sample.pdf",
      state: "failed" as const,
      error: new Error(hasRecord ? "format" : "expired"),
      diagnostic: hasRecord ? diagnostic : undefined,
    };
    try {
      const ui = render(<UploadFiles entries={[entry]} done describe={String} />);
      const row = ui.getByRole("button", { name: /sample[.]pdf/, expanded: false });
      expect(row.textContent).toContain("Diagnostics unavailable or expired.");
      expect(ui.queryByRole("button", { name: "Copy" })).toBeNull();
      fireEvent.click(row);
      const displayed = ui
        .getAllByRole("term")
        .map((term) => term.textContent + "  " + term.nextElementSibling!.textContent)
        .join("\n");
      expect(displayed).toContain("Diagnostics unavailable or expired.");
      expect(displayed).toContain("Retry");
      expect(displayed).not.toContain(entry.name);
      expect(ui.container.textContent).not.toContain(diagnostic.traceId);
      expect(ui.container.textContent).not.toContain(diagnostic.code);
      fireEvent.click(ui.getByRole("button", { name: "Copy" }));
      await ui.findByText("Copied");
      expect(writeText).toHaveBeenCalledWith(displayed);
      fireEvent.click(row);
      expect(ui.queryByRole("term")).toBeNull();
      writeText.mockRejectedValueOnce(new Error());
      fireEvent.click(row);
      fireEvent.click(ui.getByRole("button", { name: "Copy" }));
      const retry = await ui.findByRole("button", { name: "Could not copy" });
      expect(ui.queryByRole("textbox")).toBeNull();
      fireEvent.click(retry);
      await ui.findByText("Copied");
      expect(writeText).toHaveBeenLastCalledWith(displayed);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      cleanup();
      vi.unstubAllGlobals();
      await win.happyDOM.close();
    }
  },
);

test("an open report switches to the copyable summary at its retention deadline", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { userAgent: "test", clipboard: { writeText } });
  const { render, fireEvent, act, cleanup } = await import("@testing-library/react/pure");
  vi.useFakeTimers();
  const diagnostic = {
    traceId: crypto.randomUUID(),
    revision: "first",
    created: Date.now() - 7 * 86400000 + 100,
    module: "knowledge",
    stage: "parse",
    result: "failed",
    client: "web",
    type: "pdf",
  } as const;
  vi.stubGlobal("fetch", async () => Response.json([diagnostic]));
  const entry = { name: "sample.pdf", state: "failed" as const, diagnostic };
  try {
    const ui = render(<UploadFiles entries={[entry]} done describe={String} />);
    fireEvent.click(ui.getByText(entry.name));
    expect(ui.getByText(diagnostic.traceId)).toBeTruthy();
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Copy" }));
    });
    expect(ui.getByText("Copied")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(ui.queryByText(diagnostic.traceId)).toBeNull();
    expect(ui.getByRole("button", { name: /expired/, expanded: true })).toBeTruthy();
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Copy" }));
    });
    expect(writeText).toHaveBeenLastCalledWith(
      expect.stringContaining("Diagnostics unavailable or expired."),
    );
    expect(writeText.mock.calls[1]![0]).not.toContain(diagnostic.traceId);
  } finally {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await win.happyDOM.close();
  }
});

import { setImmediate } from "node:timers/promises";
import { Window } from "happy-dom";
import { test, vi, expect } from "vitest";
import { DiagnosticDetails } from "./DiagnosticDetails";

test.each([false, true])(
  "clipboard failure offers selected manual text (inline %s)",
  async (inline) => {
    const window = new Window();
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", window.document);
    vi.stubGlobal("navigator", { userAgent: "test" });
    const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
    try {
      const record = {
        revision: "first",
        created: Date.now(),
        traceId: crypto.randomUUID(),
        stage: "parse",
        code: "invalid_document",
        module: "knowledge",
        result: "failed",
        client: "web",
        type: "txt",
      } as const;
      vi.stubGlobal("fetch", async () => Response.json([record]));
      const ui = render(<DiagnosticDetails record={record} inline={inline} />);
      if (!inline) fireEvent.click(ui.getByRole("button", { name: "Details" }));
      fireEvent.click(ui.getByRole("button", { name: "Copy" }));
      const field = (await ui.findByRole("textbox")) as HTMLTextAreaElement;
      expect(ui.getByText("Select and copy manually")).toBeTruthy();
      expect(ui.queryByText("Copied")).toBeNull();
      expect(field.value).toContain("invalid_document");
      expect(field.selectionEnd).toBe(field.value.length);
    } finally {
      cleanup();
      await setImmediate();
      await window.happyDOM.close();
      vi.unstubAllGlobals();
    }
  },
);

test.each(["validation", "upload", "parse", "ocr", "embedding", "index"] as const)(
  "one click copies the %s failure and environment without the original document",
  async (stage) => {
    const window = new Window();
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", window.document);
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { userAgent: "test", clipboard: { writeText } });
    const { render, fireEvent, cleanup, act, waitFor } = await import(
      "@testing-library/react/pure"
    );
    try {
      const record = {
        revision: "first",
        traceId: crypto.randomUUID(),
        created: Date.now(),
        module: "knowledge" as const,
        stage,
        result: "failed" as const,
        code: stage + "_failed",
        causes: ["ERR_ENCODING_INVALID_ENCODED_DATA"],
        client: "desktop",
        type: "pdf",
        environment: {
          system: "linux",
          release: "6.1.0",
          arch: "x64",
          memoryMiB: 8192,
          version: "1.0.0",
          node: "24.0.0",
        },
      };
      vi.stubGlobal("fetch", async () => Response.json([record]));
      const ui = render(<DiagnosticDetails record={record} />);
      fireEvent.click(ui.getByRole("button", { name: "Details" }));
      await act(async () => {
        fireEvent.click(ui.getByRole("button", { name: "Copy" }));
      });
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      const text = writeText.mock.calls[0]![0];
      expect(text).toContain(record.traceId);
      expect(text).toContain(record.code);
      expect(text).toContain("Causes  ERR_ENCODING_INVALID_ENCODED_DATA");
      expect(text).toContain("linux");
      expect(text).toContain("pdf");
      const displayed = ui
        .getAllByRole("term")
        .map((label) => label.textContent + "  " + label.nextElementSibling!.textContent);
      expect(text).toBe(displayed.join("\n"));
      expect(text).toContain("Trace ID");
    } finally {
      cleanup();
      await setImmediate();
      await window.happyDOM.close();
      vi.unstubAllGlobals();
    }
  },
);

test.each(["clear", "reused", "error", "pending", "manual"])(
  "revokes failure details on %s",
  async (scenario) => {
    const win = new Window();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", win.document);
    const record = {
      traceId: crypto.randomUUID(),
      revision: "first",
      created: Date.now(),
      stage: "parse" as const,
      module: "knowledge" as const,
      client: "web",
      type: "txt",
      result: "failed" as const,
    };
    let cleared = false;
    const pending = Promise.withResolvers<void>();
    const writeText = vi.fn(() =>
      scenario === "pending" ? pending.promise : Promise.reject(Error()),
    );
    vi.stubGlobal("navigator", { userAgent: "test", clipboard: { writeText } });
    vi.stubGlobal("fetch", async () => {
      if (scenario === "error") throw Error();
      return Response.json(
        cleared ? (scenario === "reused" ? [{ ...record, revision: "second" }] : []) : [record],
      );
    });
    const { render, cleanup, fireEvent, act, waitFor } = await import(
      "@testing-library/react/pure"
    );
    try {
      const ui = render(<DiagnosticDetails record={record} />);
      cleared = !["manual", "pending"].includes(scenario);
      fireEvent.click(ui.getByRole("button", { name: "Details" }));
      await act(async () => {
        fireEvent.click(ui.getByRole("button", { name: "Copy" }));
      });
      if (scenario === "manual") expect(ui.getByRole("textbox")).toBeTruthy();
      if (cleared) expect(writeText).not.toHaveBeenCalled();
      cleared = true;
      if (scenario === "pending") await act(async () => pending.reject(Error()));
      await waitFor(() => expect(ui.container.querySelector("dl")).toBeNull(), { timeout: 2500 });
      expect(ui.queryByRole("textbox")).toBeNull();
      expect(ui.getByText("Expired")).toBeTruthy();
    } finally {
      cleanup();
      await setImmediate();
      await win.happyDOM.close();
      vi.unstubAllGlobals();
    }
  },
);

test("a stale report cannot reappear when reopening a failed upload after clear", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { render, act, cleanup, waitFor } = await import("@testing-library/react/pure");
  const record = {
    traceId: crypto.randomUUID(),
    revision: crypto.randomUUID(),
    created: Date.now(),
    module: "knowledge" as const,
    stage: "parse" as const,
    client: "web",
    type: "pdf",
    result: "failed" as const,
  };
  try {
    const { announceClear } = await import("../../lib/diagnosticCheck");
    const ui = render(<DiagnosticDetails record={record} />);
    await act(async () => announceClear());
    await waitFor(() => expect(ui.getByText("Expired")).toBeTruthy());
    ui.unmount();
    const next = render(<DiagnosticDetails record={record} />);
    expect(next.getByText("Expired")).toBeTruthy();
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await win.happyDOM.close();
  }
});

test.each([false, true])(
  "copy shows a check for three seconds after the clipboard write (inline %s)",
  async (inline) => {
    const win = new Window();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", win.document);
    const pending = Promise.withResolvers<void>();
    const writeText = vi.fn(() => pending.promise);
    vi.stubGlobal("navigator", { userAgent: "test", clipboard: { writeText } });
    const record = {
      traceId: crypto.randomUUID(),
      revision: "first",
      created: Date.now(),
      module: "voice",
      stage: "download",
      result: "failed",
      client: "desktop",
      type: "unknown",
    } as const;
    vi.stubGlobal("fetch", async () => Response.json([record]));
    const { render, fireEvent, cleanup, act } = await import("@testing-library/react/pure");
    vi.useFakeTimers();
    try {
      const ui = render(<DiagnosticDetails record={record} inline={inline} />);
      if (!inline) fireEvent.click(ui.getByRole("button", { name: "Details" }));
      const button = ui.getByRole("button", { name: "Copy" });
      const report = ui.container.querySelector("dl");
      expect(report).toBeTruthy();
      const labels = ui.getAllByRole("term");
      const values = ui.getAllByRole("definition");
      expect(labels[0]?.textContent).toBe("Trace ID");
      expect(values[0]?.textContent).toBe(record.traceId);
      expect(values).toHaveLength(labels.length);
      expect(report?.parentElement?.contains(button)).toBe(true);
      expect(button.querySelector("svg rect")).toBeTruthy();
      await act(async () => {
        fireEvent.click(button);
      });
      const displayed = labels.map((label, i) => label.textContent + "  " + values[i]!.textContent);
      expect(writeText).toHaveBeenCalledWith(displayed.join("\n"));
      expect(button.textContent).toBe("Copy");
      await act(async () => pending.resolve());
      expect(ui.getByText("Copied").closest("button")).toBe(button);
      expect(button.querySelector("svg path")?.getAttribute("d")).toBe("m5 12 4 4L19 6");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2999);
      });
      expect(button.textContent).toBe("Copied");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(button.textContent).toBe("Copy");
      expect(button.querySelector("svg rect")).toBeTruthy();
      expect(button.hasAttribute("disabled")).toBe(false);
    } finally {
      cleanup();
      vi.useRealTimers();
      vi.unstubAllGlobals();
      await win.happyDOM.close();
    }
  },
);

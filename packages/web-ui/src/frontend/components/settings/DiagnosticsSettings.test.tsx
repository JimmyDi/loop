import { Window } from "happy-dom";
import "../../i18n/setup";
import { vi, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { plain, type Diagnostic } from "../../../shared/diagnostics";
import { DiagnosticsSettings } from "./DiagnosticsSettings";

test("starts with failures and no download", () => {
  const html = renderToStaticMarkup(<DiagnosticsSettings />);
  expect(html).toContain('class="settings-section-title">Diagnostics</h3>');
  expect(html).toContain('aria-label="Status"');
  expect(html).toContain(">Failed</span>");
  expect(html).not.toContain('aria-label="Format"');
  expect(html).not.toContain("download=");
  expect(html).not.toContain("<footer");
  expect(html).not.toContain("Storage and privacy");
  expect(html).not.toContain("Successful and cancelled attempts stay in memory");
});

test("exports only failures, surfaces save errors, and requires confirmation before deleting", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const rows = ["failed", "success"].map((result) => ({
    traceId: crypto.randomUUID(),
    created: Date.now(),
    module: "knowledge",
    stage: "parse",
    result,
  }));
  const remove = vi.fn();
  const reads: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "DELETE") remove();
    else reads.push(url);
    return Response.json(rows.map((row) => ({ ...row, revision: "first" })));
  });
  const { render, fireEvent, cleanup, waitFor } = await import("@testing-library/react/pure");
  try {
    const ui = render(<DiagnosticsSettings />);
    const actions = Array.from(ui.container.querySelectorAll("header button"));
    expect(actions.map((button) => button.textContent)).toEqual(["Refresh", "Export", "Clear all"]);
    for (const button of actions) {
      expect(button.className).toBe(actions[0]!.className);
      expect(button.classList.contains("ghost")).toBe(true);
    }
    const download = ui.getByRole("button", { name: "Export" });
    await waitFor(() => expect(download.hasAttribute("disabled")).toBe(false));
    const blob = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      throw new Error();
    });
    fireEvent.click(download);
    expect(ui.queryByRole("dialog")).toBeNull();
    expect(await ui.findByRole("alert")).toBeTruthy();
    expect(reads[0]).toBe("/api/diagnostics?revision=1");
    expect(reads).toContain("/api/diagnostics?revision=1&id=" + rows[0]!.traceId);
    blob.mockRestore();
    fireEvent.click(ui.getByRole("button", { name: "Clear all" }));
    expect(ui.getByRole("dialog").textContent).toContain("including hidden records");
    fireEvent.click(ui.getByRole("button", { name: "Cancel" }));
    expect(ui.queryByRole("dialog")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Clear all" }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(ui.getAllByRole("button", { name: "Clear all" })[1]!);
    const empty = await ui.findByText("No matching records");
    expect(empty.previousElementSibling?.matches('svg[aria-hidden="true"]')).toBe(true);
    expect(empty.parentElement?.textContent).toBe("No matching records");
    expect(ui.queryByText("Expired")).toBeNull();
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

test("one click exports all filtered rows as redacted JSONL and reports native outcomes", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { render, fireEvent, cleanup, act, waitFor } = await import("@testing-library/react/pure");
  const rows = ["failed", "success", "failed"].map((result) => ({
    traceId: crypto.randomUUID(),
    created: Date.now(),
    module: "knowledge",
    stage: "parse",
    type: "txt",
    client: "desktop",
    result,
  }));
  const fetch = vi.fn(async () =>
    Response.json(
      rows.map((row) => ({
        ...row,
        revision: "first",
        documentId: "hidden",
        generation: "hidden",
        name: "hidden",
        path: "hidden",
      })),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  const invoke = vi.fn();
  const blob = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    throw Error();
  });
  Object.assign(win, { __LOOP_DIAGNOSTIC_EXPORT__: true, __TAURI_INTERNALS__: { invoke } });
  try {
    const ui = render(<DiagnosticsSettings />);
    const click = async (name: string) =>
      act(async () => {
        fireEvent.click(ui.getByRole("button", { name }));
      });
    await waitFor(() =>
      expect(ui.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(false),
    );
    await click("Refresh");
    expect(fetch).toHaveBeenCalledTimes(2);
    const pending = Promise.withResolvers<string>();
    invoke.mockReturnValueOnce(pending.promise);
    await click("Export");
    expect(ui.queryByRole("dialog")).toBeNull();
    expect(ui.getByRole("button", { name: "Export" }).hasAttribute("disabled")).toBe(true);
    expect(fetch).toHaveBeenLastCalledWith("/api/diagnostics?revision=1", expect.anything());
    const text = JSON.stringify(rows[0]) + "\n" + JSON.stringify(rows[2]) + "\n";
    expect(invoke).toHaveBeenCalledExactlyOnceWith("save_diagnostics", {
      preview: { format: "jsonl", text },
    });
    expect(ui.queryByText("Saved")).toBeNull();
    await act(async () => pending.resolve("saved"));
    expect(ui.getByText("Saved")).toBeTruthy();
    invoke.mockResolvedValueOnce("cancelled");
    await click("Export");
    expect(ui.getByRole("alert").textContent).toContain("Could not save");
    invoke
      .mockResolvedValueOnce("failed")
      .mockResolvedValueOnce({ status: "saved" })
      .mockRejectedValueOnce(Error())
      .mockImplementationOnce(() => {
        throw Error();
      });
    for (let i = 0; i < 5; i++) {
      if (i === 4) Reflect.deleteProperty(win, "__TAURI_INTERNALS__");
      await click("Export");
      expect(ui.getByRole("alert").textContent).toContain("Could not save");
    }
    expect(invoke).toHaveBeenCalledTimes(6);
    expect(blob).not.toHaveBeenCalled();
  } finally {
    cleanup();
    vi.restoreAllMocks();
    await win.happyDOM.close();
    vi.unstubAllGlobals();
  }
});

test.each(["browser", "desktop", "error", "reused", "copy"])(
  "rejects stale %s records before delivery",
  async (scenario) => {
    const win = new Window();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", win.document);
    const invoke = vi.fn().mockResolvedValue("saved");
    if (scenario !== "browser")
      Object.assign(win, { __LOOP_DIAGNOSTIC_EXPORT__: true, __TAURI_INTERNALS__: { invoke } });
    const blob = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      throw Error();
    });
    const row = {
      traceId: crypto.randomUUID(),
      revision: "first",
      created: Date.now(),
      stage: "parse",
      module: "knowledge",
      client: "web",
      type: "txt",
      result: "failed",
    };
    let cleared = false;
    vi.stubGlobal("fetch", async () => {
      if (cleared && scenario === "error") throw Error();
      return Response.json(
        cleared ? (scenario === "reused" ? [{ ...row, revision: "second" }] : []) : [row],
      );
    });
    const { render, cleanup, fireEvent, act } = await import("@testing-library/react/pure");
    try {
      const ui = render(<DiagnosticsSettings />);
      const rowButton = await ui.findByRole("button", { name: /Parsing/ });
      if (scenario === "copy") fireEvent.click(rowButton);
      cleared = true;
      await act(async () => {
        fireEvent.click(ui.getByRole("button", { name: scenario === "copy" ? "Copy" : "Export" }));
      });
      expect(invoke).not.toHaveBeenCalled();
      expect(blob).not.toHaveBeenCalled();
      expect(ui.container.querySelector("pre, .diagnostic-report dl")).toBeNull();
      expect(ui.getByText("No matching records")).toBeTruthy();
      expect(ui.queryByText("Expired")).toBeNull();
    } finally {
      cleanup();
      vi.restoreAllMocks();
      await win.happyDOM.close();
      vi.unstubAllGlobals();
    }
  },
);

test.each(["copy", "save"])(
  "a second page clears while %s validation is in flight",
  async (action) => {
    const win = new Window();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", win.document);
    const invoke = vi.fn().mockResolvedValue("saved");
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { userAgent: "test", clipboard: { writeText } });
    Object.assign(win, { __LOOP_DIAGNOSTIC_EXPORT__: true, __TAURI_INTERNALS__: { invoke } });
    const row = {
      traceId: crypto.randomUUID(),
      revision: "first",
      created: Date.now(),
      stage: "parse",
      module: "knowledge",
      client: "web",
      type: "txt",
      result: "failed",
    };
    const delayed = Promise.withResolvers<Response>();
    let reads = 0;
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) =>
      init.method === "DELETE"
        ? Response.json({})
        : ++reads <= 2
          ? Response.json([row])
          : delayed.promise,
    );
    const { render, cleanup, fireEvent, act, within, waitFor } = await import(
      "@testing-library/react/pure"
    );
    try {
      const ui = render(
        <>
          <div>
            <DiagnosticsSettings />
          </div>
          <div>
            <DiagnosticsSettings />
          </div>
        </>,
      );
      const [a, b] = Array.from(ui.container.children, (element) => within(element as HTMLElement));
      const rowButton = await a!.findByRole("button", { name: /Parsing/ });
      await b!.findByRole("button", { name: /Parsing/ });
      if (action === "copy") fireEvent.click(rowButton);
      fireEvent.click(a!.getByRole("button", { name: action === "save" ? "Export" : "Copy" }));
      expect(reads).toBe(3);
      fireEvent.click(b!.getByText("Clear all"));
      fireEvent.click(within(b!.getByRole("dialog")).getByRole("button", { name: "Clear all" }));
      await b!.findByText("No matching records");
      await waitFor(() => expect(a!.getByText("No matching records")).toBeTruthy());
      expect(a!.queryByText("Expired")).toBeNull();
      await act(async () => delayed.resolve(Response.json([row])));
      expect(invoke).not.toHaveBeenCalled();
      expect(writeText).not.toHaveBeenCalled();
      expect(ui.container.querySelector("pre, .diagnostic-report dl")).toBeNull();
    } finally {
      cleanup();
      await win.happyDOM.close();
      vi.unstubAllGlobals();
    }
  },
);

test.each(["clear", "expiry", "partial"])(
  "invalidates visible details on %s even during native save",
  async (mode) => {
    const win = new Window();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", win.document);
    const pending = Promise.withResolvers<string>();
    const invoke = vi.fn(() => pending.promise);
    Object.assign(win, { __LOOP_DIAGNOSTIC_EXPORT__: true, __TAURI_INTERNALS__: { invoke } });
    const row = {
      traceId: crypto.randomUUID(),
      revision: "one",
      created: Date.now() - 168 * 3600000 + 850,
      stage: "parse",
      module: "knowledge",
      result: "failed",
    };
    const list =
      mode === "partial"
        ? [{ ...row, created: Date.now() - 10, traceId: crypto.randomUUID() }, row]
        : [row];
    vi.stubGlobal("fetch", async () => Response.json(list));
    const { render, fireEvent, cleanup, act, waitFor } = await import(
      "@testing-library/react/pure"
    );
    try {
      const ui = render(<DiagnosticsSettings />);
      fireEvent.click((await ui.findAllByRole("button", { name: /Parsing/ }))[0]!);
      if (mode === "clear") {
        const { announceClear } = await import("../../lib/diagnosticCheck");
        announceClear();
      } else {
        fireEvent.click(ui.getByText("Export"));
        await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
      }
      await waitFor(() => expect(ui.getByText("No matching records")).toBeTruthy(), {
        timeout: mode === "clear" ? 500 : 1500,
      });
      await act(async () => pending.resolve("saved"));
      expect(ui.queryByText("Expired")).toBeNull();
      expect(ui.queryByText("Saved")).toBeNull();
      expect(ui.container.querySelector("pre, .diagnostic-report dl")).toBeNull();
      expect(ui.getByText("Refresh").hasAttribute("disabled")).toBe(false);
    } finally {
      cleanup();
      await win.happyDOM.close();
      vi.unstubAllGlobals();
    }
  },
);

test("voice exports retain structured causes and exclude nested extra fields", async () => {
  const { report } = await import("../../../shared/diagnostics");
  const row = {
    module: "voice",
    stage: "download",
    created: Date.now(),
    traceId: crypto.randomUUID(),
    type: "unknown",
    client: "web",
    result: "failed",
    schemaVersion: 1,
    transfer: {
      component: "asr",
      total: 100,
      received: 12,
      retries: 2,
      httpStatus: 503,
      reason: "download_failed",
      extra: "hidden",
    },
    environment: { extra: "hidden" },
    stages: { download: { status: "failed", elapsedMs: 1, extra: "hidden" } },
  } as unknown as Diagnostic;
  expect(JSON.stringify(report(row))).not.toContain("hidden");
  expect(report(row).transfer?.received).toBe(12);
  expect(plain(row)).toContain("HTTP status  503");
  expect(plain(row)).toMatch(/download  failed  1 ms$/);
});

test("distinguishes loading, an empty filter and a failed refresh, and clears filters", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const pending = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(pending.promise).mockRejectedValue(Error()));
  const { render, cleanup, fireEvent } = await import("@testing-library/react/pure");
  try {
    const ui = render(<DiagnosticsSettings />);
    expect(ui.getByText("Loading…")).toBeTruthy();
    expect(ui.queryByText("No matching records")).toBeNull();
    pending.resolve(
      Response.json([
        {
          traceId: crypto.randomUUID(),
          created: Date.now(),
          result: "success",
          stage: "download",
          module: "voice",
          revision: "first",
        },
      ]),
    );
    const filtered = await ui.findByText("No matching records");
    expect(filtered.previousElementSibling?.matches('svg[aria-hidden="true"]')).toBe(true);
    fireEvent.click(ui.getByRole("button", { name: "Show all records" }));
    expect(ui.getByRole("button", { name: /Voice.*Download.*Succeeded/ })).toBeTruthy();
    fireEvent.click(ui.getByRole("button", { name: "Module" }));
    fireEvent.click(ui.getByRole("menuitemradio", { name: "Knowledge" }));
    expect(ui.getByText("No matching records")).toBeTruthy();
    expect(ui.getByRole("button", { name: "Export" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(ui.getByRole("button", { name: "Refresh" }));
    await ui.findByRole("alert");
    expect(ui.queryByText("No matching records")).toBeNull();
  } finally {
    cleanup();
    await win.happyDOM.close();
    vi.unstubAllGlobals();
  }
});

test.each([false, true])(
  "one click includes matches beyond page one (above 1 MiB %s)",
  async (oversized) => {
    const win = new Window();
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", win.document);
    const rows = Array.from({ length: oversized ? 550 : 11 }, () => ({
      traceId: crypto.randomUUID(),
      created: Date.now(),
      revision: "first",
      module: "knowledge",
      stage: "parse",
      result: "failed",
      models: oversized ? "文".repeat(650) : "synthetic\nmodel",
    }));
    const invoke = vi.fn().mockResolvedValue("saved");
    Object.assign(win, { __LOOP_DIAGNOSTIC_EXPORT__: true, __TAURI_INTERNALS__: { invoke } });
    vi.stubGlobal("fetch", async () => Response.json(rows));
    const { render, cleanup, fireEvent } = await import("@testing-library/react/pure");
    try {
      const ui = render(<DiagnosticsSettings />);
      await ui.findByText("Show more");
      fireEvent.click(ui.getByRole("button", { name: "Export" }));
      expect(ui.queryByRole("dialog")).toBeNull();
      await ui.findByText("Saved");
      expect(invoke).toHaveBeenCalledOnce();
      const text: string = invoke.mock.calls[0]![1].preview.text;
      if (oversized) expect(Buffer.byteLength(text)).toBeGreaterThan(1024 * 1024);
      expect(text.endsWith("\n")).toBe(true);
      expect(
        text
          .slice(0, -1)
          .split("\n")
          .map((line) => JSON.parse(line)),
      ).toEqual(rows.map(({ revision, ...row }) => row));
    } finally {
      cleanup();
      await win.happyDOM.close();
      vi.unstubAllGlobals();
    }
  },
);

test("clear confirmation has a safe close action and shows progress and retry feedback", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const request = Promise.withResolvers<Response>();
  const remove = vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue(Response.json({}));
  const row = {
    traceId: crypto.randomUUID(),
    created: Date.now(),
    stage: "parse",
    module: "knowledge",
    result: "failed",
    revision: "first",
  };
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) =>
    init.method === "DELETE" ? remove() : Response.json([row]),
  );
  const { render, cleanup, fireEvent, within, act } = await import("@testing-library/react/pure");
  try {
    const ui = render(<DiagnosticsSettings />);
    await ui.findByRole("button", { name: /Parsing/ });
    const open = ui.getByRole("button", { name: "Clear all" });
    fireEvent.click(open);
    const dialog = () => ui.getByRole("dialog", { name: "Clear all diagnostics?" });
    expect(dialog().textContent).toContain("cannot be undone");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Close" }));
    expect(ui.queryByRole("dialog")).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(open);
    const popup = within(dialog());
    fireEvent.click(popup.getByRole("button", { name: "Clear all" }));
    expect(popup.getByRole("button", { name: "Clearing…" })).toBeTruthy();
    for (const button of popup.getAllByRole("button"))
      expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent(dialog(), new win.Event("cancel", { cancelable: true }) as unknown as Event);
    await act(async () => request.resolve(Response.json({}, { status: 500 })));
    expect(popup.getByRole("alert").textContent).toBe("Could not clear diagnostics. Try again.");
    fireEvent.click(popup.getByRole("button", { name: "Clear all" }));
    await ui.findByText("No matching records");
    expect(remove).toHaveBeenCalledTimes(2);
    expect(ui.queryByRole("dialog")).toBeNull();
  } finally {
    cleanup();
    await win.happyDOM.close();
    vi.unstubAllGlobals();
  }
});

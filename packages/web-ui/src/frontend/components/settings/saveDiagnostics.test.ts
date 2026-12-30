import { test, expect, vi } from "vitest";
import { saveDiagnostics } from "./saveDiagnostics";

test("checks the UTF-8 boundary before invoking native save", async () => {
  const invoke = vi.fn().mockResolvedValue("saved");
  vi.stubGlobal("window", { __LOOP_DIAGNOSTIC_EXPORT__: true, __TAURI_INTERNALS__: { invoke } });
  try {
    const text = "é".repeat(524288);
    expect(await saveDiagnostics("txt", text)).toBe("saved");
    expect(await saveDiagnostics("json", text + "a")).toBe("saveFailed");
    expect(await saveDiagnostics("txt", "")).toBe("saveFailed");
    expect(invoke).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("browser reports only a download request and never invokes an unflagged bridge", async () => {
  const invoke = vi.fn();
  const link = { download: "", href: "", click: vi.fn() };
  vi.stubGlobal("window", { __TAURI_INTERNALS__: { invoke } });
  vi.stubGlobal("document", { createElement: () => link });
  const blob = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:synthetic");
  vi.useFakeTimers();
  try {
    expect(await saveDiagnostics("txt", "example")).toBe("downloadStarted");
    expect(link.click).toHaveBeenCalledOnce();
    expect(blob).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
    vi.runAllTimers();
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

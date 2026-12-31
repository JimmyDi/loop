import { Window } from "happy-dom";
import { useLayoutEffect } from "react";
import { expect, test, vi } from "vitest";

import { useDiagnostics } from "./useDiagnostics";

test("an export started as soon as refreshed records appear uses the new selection", async () => {
  const win = new Window();
  const invoke = vi.fn().mockResolvedValue("saved");
  Object.assign(win, { __LOOP_DIAGNOSTIC_EXPORT__: true, __TAURI_INTERNALS__: { invoke } });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const row = {
    traceId: crypto.randomUUID(),
    created: Date.now(),
    module: "knowledge",
    stage: "parse",
    result: "failed",
  };
  vi.stubGlobal("fetch", async () => Response.json([{ ...row, revision: "first" }]));
  const { renderHook, cleanup, act } = await import("@testing-library/react/pure");
  try {
    const { result } = renderHook(() => {
      const log = useDiagnostics();
      useLayoutEffect(() => {
        if (log.rows.length) void log.save();
      }, [log.rows]);
      return log.result;
    });
    await act(async () => {});
    expect(result.current).toBe("saved");
    expect(invoke).toHaveBeenCalledExactlyOnceWith("save_diagnostics", {
      preview: { format: "jsonl", text: JSON.stringify(row) + "\n" },
    });
  } finally {
    cleanup();
    await win.happyDOM.close();
    vi.unstubAllGlobals();
  }
});

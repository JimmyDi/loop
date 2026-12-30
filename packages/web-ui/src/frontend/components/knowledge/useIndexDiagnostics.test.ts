import { Window } from "happy-dom";
import { test, expect, vi } from "vitest";
import { useIndexDiagnostics } from "./useIndexDiagnostics";
import type { UploadBatch } from "./upload";

test("shows only the matching async failure and retries indexing without another upload", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { renderHook, act, waitFor, cleanup } = await import("@testing-library/react/pure");
  const traceId = crypto.randomUUID();
  const show = vi.fn();
  const retry = vi.fn();
  vi.stubGlobal("fetch", async () =>
    Response.json({
      created: Date.now(),
      result: "failed",
      stage: "embedding",
      code: "embedding_failed",
      traceId,
    }),
  );
  try {
    const rows = [
      {
        id: "doc",
        name: "sample.txt",
        ready: false,
        embedding: { done: 0, total: 1, failed: true },
      },
    ];
    const { result, rerender } = renderHook(
      ({ batch }: { batch?: UploadBatch }) => useIndexDiagnostics(rows, batch, show, retry),
      { initialProps: { batch: undefined } as { batch?: UploadBatch } },
    );
    act(() => result.current.remember("doc", { traceId }));
    rerender({});
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    const item = show.mock.calls[0]![0].entries[0];
    expect(item.diagnostic.traceId).toBe(traceId);
    item.retryIndex();
    expect(retry).toHaveBeenCalledWith("doc");
  } finally {
    cleanup();
    vi.unstubAllGlobals();
  }
});

test("reopens the current row after page changes and remount, checking known attempts strictly", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
  const show = vi.fn();
  const retry = vi.fn();
  const rows = ["a", "b"].map((id) => ({
    id,
    name: "same.txt",
    size: 1,
    ready: false,
    embedding: { done: 0, total: 1, failed: true },
  }));
  const expected = { traceId: crypto.randomUUID(), generation: crypto.randomUUID() };
  const fetch = vi.fn(async (_: string, init: RequestInit) => {
    const { documentId } = JSON.parse(String(init.body));
    return Response.json({
      created: Date.now(),
      traceId: documentId === "a" ? expected.traceId : "other",
      result: "failed",
    });
  });
  vi.stubGlobal("fetch", fetch);
  try {
    const mount = () =>
      renderHook((page: typeof rows) => useIndexDiagnostics(page, undefined, show, retry), {
        initialProps: rows,
      });
    const first = mount();
    first.rerender(rows.slice(1));
    first.rerender(rows);
    first.unmount();
    const hook = mount();
    await act(async () => hook.result.current.open(rows[0]!));
    expect(show.mock.calls[0]![0].entries[0].diagnostic.traceId).toBe(expected.traceId);
    expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toEqual({ documentId: "a" });
    await act(async () => hook.result.current.remember("b", expected));
    expect(JSON.parse(String(fetch.mock.calls.at(-1)![1].body))).toEqual({
      documentId: "b",
      expected,
    });
    expect(show).toHaveBeenCalledTimes(1);
  } finally {
    cleanup();
    await win.happyDOM.close();
    vi.unstubAllGlobals();
  }
});

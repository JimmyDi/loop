import { test, expect, vi } from "vitest";
import { uploadFiles, type UploadBatch } from "./upload";

test("cancels the running request, stops the queue and waits for rollback, including retries", async () => {
  const requests: string[] = [];
  let current: UploadBatch | undefined;
  let fail = true;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    requests.push(init.method + " " + url);
    if (url.endsWith("start")) return Response.json({ batch: "test" });
    if (url.endsWith("b.txt")) {
      current?.cancel();
      init.signal?.throwIfAborted();
    }
    if (init.method === "DELETE" && fail) {
      fail = false;
      return Response.json({}, { status: 500 });
    }
    return Response.json({ id: "file" });
  });
  try {
    await uploadFiles(
      ["a.txt", "b.txt", "c.txt"].map((name) => new File(["text"], name)),
      100,
      (state) => {
        current = state;
        if (state?.phase === "rollbackFailed") state.cancel();
      },
    );
    expect(current).toBeUndefined();
    expect(requests).toEqual([
      "POST /api/knowledge/upload?batch=start",
      "POST /api/knowledge/upload?batch=test&name=a.txt",
      "POST /api/knowledge/upload?batch=test&name=b.txt",
      "DELETE /api/knowledge/upload?batch=test",
      "DELETE /api/knowledge/upload?batch=test",
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("reports live OCR pages only for the active file", async () => {
  const result = Promise.withResolvers<Response>();
  const updates: UploadBatch[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("start")) return Response.json({ batch: "test" });
    if (url.endsWith(".pdf")) return result.promise;
    if (!init.method) return Response.json({ progress: { page: 2, total: 4 } });
    return Response.json({});
  });
  try {
    await uploadFiles([new File(["a"], "a.pdf"), new File(["b"], "b.txt")], 100, (state) => {
      if (!state) return;
      updates.push(state);
      if (state.entries[0]?.progress) result.resolve(Response.json({ id: "first" }));
    });
    expect(updates.some((s) => s.entries[0]?.progress?.page === 2)).toBe(true);
    expect(
      updates.at(-1)?.entries.every((entry) => entry.state === "success" && !entry.progress),
    ).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

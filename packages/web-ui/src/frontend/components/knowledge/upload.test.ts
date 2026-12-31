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

test("assigns separate traces before validation and on retry", async () => {
  const ids = new Set<string>();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("start")) return Response.json({ batch: "test" });
    const id = new Headers(init.headers).get("x-loop-trace");
    if (id) ids.add(id);
    return Response.json({});
  });
  try {
    const files = [new File(["a"], "a.txt"), new File(["xx"], "a.txt")];
    for (let i = 0; i < 2; i++)
      await uploadFiles(files, 1, (state) => {
        if (state?.phase === "done")
          expect(state.entries.map((e) => e.state)).toEqual(["success", "failed"]);
      });
    expect(ids.size).toBe(4);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("keeps the OCR error when history is unavailable", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("start")) return Response.json({ batch: "test" });
    if (url.includes("diagnostics")) throw new Error("offline");
    return Response.json(
      { code: "knowledge_ocr_required", message: "private-marker" },
      { status: 422 },
    );
  });
  try {
    let batch: UploadBatch | undefined;
    await uploadFiles([new File(["private-marker"], "private-marker.pdf")], 100, (value) => {
      batch = value;
    });
    const row = batch?.entries[0]?.diagnostic;
    expect(row).toMatchObject({ stage: "ocr", code: "knowledge_ocr_required" });
    expect(JSON.stringify(row)).not.toContain("private-marker");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("keeps attempts distinct when the UUID convenience method is unavailable", async () => {
  const random = crypto.getRandomValues.bind(crypto);
  vi.stubGlobal("crypto", { getRandomValues: random });
  const ids = new Set<string>();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("start")) return Response.json({ batch: "test" });
    if (init.body) ids.add(new Headers(init.headers).get("x-loop-trace") ?? "");
    return Response.json({ id: "ok" });
  });
  try {
    await uploadFiles([new File([], "a.txt"), new File([], "a.txt")], 10, () => {});
    expect(ids.size).toBe(2);
    expect([...ids].every((id) => id.length === 36)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("uses the server attempt and inline parse summary", async () => {
  const attempt = { traceId: crypto.randomUUID(), generation: crypto.randomUUID() };
  const remember = vi.fn();
  const diagnostic = {
    traceId: crypto.randomUUID(),
    result: "failed",
    stage: "parse",
    created: Date.now(),
    code: "ERR_ENCODING_INVALID_ENCODED_DATA",
    type: "txt",
  };
  const fetch = vi.fn(async (url: string) =>
    url.endsWith("start")
      ? Response.json({ batch: "test" })
      : url.endsWith("b.txt")
        ? Response.json({ code: "invalid_document", diagnostic }, { status: 400 })
        : Response.json({ id: "doc", attempt }),
  );
  vi.stubGlobal("fetch", fetch);
  try {
    let done: UploadBatch | undefined;
    await uploadFiles(
      [new File(["a"], "a.ts"), new File([new Uint8Array([255])], "b.txt")],
      10,
      (value) => {
        done = value;
      },
      remember,
    );
    expect(done?.entries[1]?.diagnostic).toEqual(diagnostic);
    expect(remember).toHaveBeenCalledWith("doc", attempt, "a.ts");
    expect(fetch).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllGlobals();
  }
});

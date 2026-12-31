import { DiagnosticStore } from "@loop/coding-agent";
import { test, expect, vi } from "vitest";
import { type Diagnostic, report } from "../../shared/diagnostics";
import { attemptKey, startAttempt, diagnosticRoutes } from "./diagnostics";

test("default GET selected rows match the settings JSONL export byte for byte", async () => {
  const store = new DiagnosticStore();
  const route = diagnosticRoutes(store);
  const read = async (query: string): Promise<Diagnostic[]> => {
    const url = new URL("http://localhost/api/diagnostics" + query);
    const response = await route(new Request(url), url, { remote: false, principal: "test" });
    return response!.json();
  };
  try {
    for (const type of ["txt", "ts", "md"]) store.start({ type }).fail(new Error("network"));
    const rows = await read("");
    expect(rows).toHaveLength(3);
    const selected = (items: Diagnostic[]) => items.filter((row) => row.type !== "ts");
    const web = selected(await read("?revision=1"));
    expect(web).toHaveLength(2);
    const lines = web.map((item) => JSON.stringify(report(item)) + "\n").join("");
    expect(
      selected(rows)
        .map((item) => JSON.stringify(item) + "\n")
        .join(""),
    ).toBe(lines);
    expect(web.every((row) => row.revision)).toBe(true);
    expect(await read("?revision=1&id=" + web[0]!.traceId)).toEqual([web[0]]);
  } finally {
    await store.close();
  }
});

test("current lookup isolates retries and generations, rejects remote access and honors retention", async () => {
  const store = new DiagnosticStore();
  const route = diagnosticRoutes(store);
  const url = new URL("http://localhost/api/diagnostics/current");
  const documentId = crypto.randomUUID();
  const read = async (expected?: unknown, remote = false) =>
    (
      await route(
        new Request(url, {
          method: "POST",
          body: JSON.stringify({ documentId, expected }),
          headers: { "Content-Type": "application/json" },
        }),
        url,
        { remote, principal: "test" },
      )
    )?.json();
  const start = () => {
    const trace = startAttempt(store, new Request(url), "ts")!;
    const generation = crypto.randomUUID();
    trace.associate(documentId, generation);
    expect(attemptKey(trace)).toEqual({ traceId: trace.summary()!.traceId, generation });
    trace.enter("embedding");
    trace.fail(new Error("invalid_embeddings"));
    return { traceId: trace.summary()!.traceId, generation };
  };
  const old = start();
  const current = start();
  expect(await read()).toMatchObject({ traceId: current.traceId });
  expect(await read(current)).toEqual(await read());
  expect(await read(old)).toBeNull();
  expect(await read({ ...current, generation: old.generation })).toBeNull();
  expect(JSON.stringify(await read())).not.toContain(documentId);
  expect(JSON.stringify(await read())).not.toContain(current.generation);
  await expect(read(current, true)).rejects.toMatchObject({ status: 403 });
  store.clear();
  expect(await read()).toBeNull();
  const next = start();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 168 * 3600000);
  try {
    expect(await read(next)).toBeNull();
  } finally {
    clock.mockRestore();
    await store.close();
  }
});

test("clearing rotates the server revision even for a replayed trace and creation time", async () => {
  const store = new DiagnosticStore();
  const route = diagnosticRoutes(store);
  const url = new URL("http://localhost/api/diagnostics?revision=1");
  const headers = {
    "x-loop-trace": crypto.randomUUID(),
    "x-loop-created": String(Date.now()),
    "x-loop-confirm": "clear",
    "content-type": "application/json",
  };
  const call = async (method: string) =>
    (
      await route(
        new Request(url, {
          method,
          headers,
          body:
            method === "POST"
              ? JSON.stringify({ type: "txt", code: "invalid_document" })
              : undefined,
        }),
        url,
        { remote: false, principal: "test" },
      )
    )?.json();
  const first = await call("POST");
  expect(first.revision).toEqual(expect.any(String));
  expect(await call("GET")).toEqual([first]);
  await call("DELETE");
  expect(await call("GET")).toEqual([]);
  const next = await call("POST");
  expect(next.traceId).toBe(first.traceId);
  expect(next.created).toBe(first.created);
  expect(next.revision).not.toBe(first.revision);
});

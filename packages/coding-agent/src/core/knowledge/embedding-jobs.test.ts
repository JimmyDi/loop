import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { DiagnosticStore } from "../diagnostics/store";
import { knowledgeModel } from "../model-runtime";
import { KnowledgeLibrary } from "./library";
import { KnowledgeManager } from "./manager";
import { KnowledgeResources } from "./resources";

vi.mock("../model-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../model-runtime")>()),
  knowledgeModel: vi.fn(),
}));

let dir: string;
let library: KnowledgeLibrary;
let activeStore: DiagnosticStore | undefined;
let manager: KnowledgeManager;
const vector = (): Float32Array => new Float32Array([1, 0]);
const embed = vi.fn(async (texts: string[], _signal: AbortSignal) => texts.map(vector));
const query = vi.fn(async () => vector());
const rank = vi.fn(async (_query: string, texts: string[]) => texts.map(() => 0));
const model = { id: "test", embed, query, rank };

beforeEach(async () => {
  dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  library = new KnowledgeLibrary(dir);
  manager = new KnowledgeManager("task", dir);
  vi.mocked(knowledgeModel).mockReturnValue(model);
});
afterEach(async () => {
  await activeStore?.close();
  activeStore = undefined;
  vi.resetAllMocks();
  await rm(dir, { recursive: true, force: true });
});

test("resumes missing batches after failure and preserves progress on reopen", async () => {
  const id = library.add("source", "one ".repeat(1000));
  embed
    .mockImplementationOnce(async (texts) => texts.map(vector))
    .mockRejectedValueOnce(new Error("interrupted"));
  await library.addSources("task", [id], undefined, "background");
  await expect(manager.search("one")).rejects.toThrow("in progress");
  await vi.waitFor(() => expect(manager.sources()[0]?.embedding?.failed).toBe(true));
  const reopened = new KnowledgeLibrary(dir);
  const progress = reopened.list()[0]!.embedding!;
  expect(progress.done).toBeGreaterThan(0);
  expect(reopened.page().documents[0]?.embedding).toEqual(progress);
  expect(reopened.indexStatuses([id])).toEqual([{ id, ready: false, embedding: progress }]);
  await expect(manager.search("one")).rejects.toThrow("indexing failed");
  expect(query).not.toHaveBeenCalled();
  expect(reopened.retryIndex(id).embedding?.done).toBe(progress.done);
  await vi.waitFor(() => expect(manager.sources()[0]?.ready).toBe(true));
  expect(reopened.indexStatuses([id])).toEqual([{ id, ready: true }]);
  expect(embed.mock.calls.slice(2).flatMap(([texts]) => texts)).toHaveLength(
    progress.total - progress.done,
  );
});

test("deleting an indexing document aborts its work and prevents late writes", async () => {
  const id = library.add("source", "first");
  const started = Promise.withResolvers<AbortSignal>();
  const result = Promise.withResolvers<Float32Array[]>();
  embed.mockImplementationOnce((_, signal) => {
    started.resolve(signal);
    return result.promise;
  });
  const grant = library.addSources("task", [id]);
  const signal = await started.promise;
  library.remove([id]);
  expect(signal.aborted).toBe(true);
  result.resolve([vector()]);
  await expect(grant).rejects.toThrow();
  expect(library.list()).toEqual([]);
  expect(manager.sources()).toEqual([]);
});

test("cancelling a grant leaves shared work available to another task", async () => {
  const id = library.add("source", "first");
  const controller = new AbortController();
  const grant = library.addSources("task", [id], controller.signal);
  controller.abort();
  await expect(grant).rejects.toThrow();
  await library.addSources("other", [id]);
  expect(manager.sources()).toEqual([]);
  expect(embed).toHaveBeenCalledTimes(1);
});

test("uninstall pauses indexing and retains the task grant and completed batches for reinstall", async () => {
  const id = library.add("source", "first ".repeat(1000));
  const started = Promise.withResolvers<AbortSignal>();
  const result = Promise.withResolvers<Float32Array[]>();
  embed
    .mockImplementationOnce(async (texts) => texts.map(vector))
    .mockImplementationOnce((_, signal) => {
      started.resolve(signal);
      return result.promise;
    });
  await library.addSources("task", [id], undefined, "background");
  const signal = await started.promise;
  const progress = manager.sources()[0]!.embedding!;
  expect(progress.done).toBeGreaterThan(0);
  await new KnowledgeResources(dir).uninstall();
  expect(signal.aborted).toBe(true);
  vi.mocked(knowledgeModel).mockReturnValue(undefined);
  result.resolve([vector()]);
  expect(manager.sources()).toEqual([{ id, name: "source", ready: false }]);
  vi.mocked(knowledgeModel).mockReturnValue(model);
  expect(manager.sources()[0]?.embedding).toEqual(progress);
  await vi.waitFor(() => expect(manager.sources()[0]?.ready).toBe(true));
  expect(embed.mock.calls.slice(2).flatMap(([texts]) => texts)).toHaveLength(
    progress.total - progress.done,
  );
});
test("keeps background embedding errors on their original trace and splits retries", async () => {
  const store = new DiagnosticStore(dir);
  activeStore = store;
  const trace = store.start({ type: "txt" });
  embed.mockRejectedValueOnce(new Error("private-marker"));
  const id = await library.importFile(
    "sample.txt",
    (async function* () {
      yield Buffer.from("data");
    })(),
    new AbortController().signal,
    undefined,
    trace,
  );
  await vi.waitFor(() =>
    expect(store.list()[0]).toMatchObject({
      result: "failed",
      stage: "embedding",
      code: "embedding_failed",
    }),
  );
  library.retryIndex(id, store.start({}));
  await vi.waitFor(() => expect(store.list()[0]).toMatchObject({ result: "success" }));
  expect(store.list()).toHaveLength(2);
});

test("storage failure preserves imports and sanitized UTF-8 parse diagnostics", async () => {
  const store = new DiagnosticStore(join(dir, "blocked"));
  activeStore = store;
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(dir, "blocked"), "fixture");
  const bytes = async function* (value: number) {
    yield Buffer.of(value);
  };
  const signal = new AbortController().signal;
  const trace = store.start({});
  await expect(
    library.importFile("private-marker.txt", bytes(255), signal, undefined, trace),
  ).rejects.toMatchObject({ code: "ERR_ENCODING_INVALID_ENCODED_DATA" });
  expect(trace.summary()).toMatchObject({
    stage: "parse",
    code: "ERR_ENCODING_INVALID_ENCODED_DATA",
    causes: ["ERR_ENCODING_INVALID_ENCODED_DATA"],
    environment: { node: process.versions.node },
  });
  expect(JSON.stringify(trace.summary())).not.toContain("private-marker");
  const good = store.start({});
  await library.importFile("sample.txt", bytes(65), signal, undefined, good);
  await vi.waitFor(() => expect(good.summary()?.result).toBe("success"));
});

test("same generation shares inference but mirrors live stages and errors to each retry", async () => {
  const store = new DiagnosticStore(dir);
  activeStore = store;
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<Float32Array[]>();
  embed.mockImplementationOnce(() => {
    started.resolve();
    return result.promise;
  });
  const id = library.add("sample.TS", "sample");
  const a = store.start({});
  library.retryIndex(id, a);
  await started.promise;
  const b = store.start({});
  library.retryIndex(id, b);
  const live = b.summary();
  result.reject(new Error("knowledge_runtime_missing", { cause: new Error("private-marker") }));
  await vi.waitFor(() => expect(b.summary()?.result).toBe("failed"));
  expect(live?.stage).toBe("embedding");
  expect(embed).toHaveBeenCalledTimes(1);
  expect(new Set(store.list().map((row) => row.traceId)).size).toBe(2);
  for (const row of store.list())
    expect(row).toMatchObject({
      type: "ts",
      stage: "embedding",
      code: "knowledge_runtime_missing",
      causes: ["knowledge_runtime_missing"],
    });
});

test.each(["txt", "ts"])("classifies %s from the import extension", async (type) => {
  const store = new DiagnosticStore(dir);
  activeStore = store;
  const trace = store.start({ type: "text" });
  await library.importFile(
    "private-marker." + type.toUpperCase(),
    (async function* () {
      yield Buffer.from("sample");
    })(),
    new AbortController().signal,
    undefined,
    trace,
  );
  await vi.waitFor(() => expect(trace.summary()?.result).toBe("success"));
  expect(trace.summary()?.type).toBe(type);
});

test("retrieves current attempts independently of page and matching metadata", async () => {
  const store = new DiagnosticStore(dir);
  activeStore = store;
  const upload = async (name: string) => {
    const trace = store.start({});
    const id = await library.importFile(
      name,
      (async function* () {
        yield Buffer.from("same");
      })(),
      new AbortController().signal,
      undefined,
      trace,
    );
    await vi.waitFor(() => expect(trace.summary()?.result).toBe("failed"));
    return { id, trace };
  };
  embed
    .mockRejectedValueOnce(new Error("knowledge_integrity_failed"))
    .mockRejectedValueOnce(new Error("knowledge_inference_failed"));
  const a = await upload("a.txt");
  const b = await upload("b.txt");
  expect(library.page({ limit: 1 }).documents).toHaveLength(1);
  expect(store.current(a.id)).toEqual(a.trace.summary());
  expect(store.current(b.id)).toEqual(b.trace.summary());
  const retry = store.start({});
  library.retryIndex(a.id, retry);
  expect(store.current(a.id)?.result).toBe("running");
  expect(store.current(a.id, { traceId: a.trace.summary()?.traceId })).toBeUndefined();
  await vi.waitFor(() => expect(store.current(a.id)?.result).toBe("success"));
  expect(store.current(b.id)?.code).toBe("knowledge_inference_failed");
});

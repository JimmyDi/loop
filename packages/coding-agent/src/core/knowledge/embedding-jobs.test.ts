import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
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

import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { knowledgeModel } from "../model-runtime";
import { KnowledgeLibrary } from "./library";
import { KnowledgeManager } from "./manager";

vi.mock("../model-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../model-runtime")>()),
  knowledgeModel: vi.fn(),
}));

let dir: string;
let library: KnowledgeLibrary;
let manager: KnowledgeManager;
const vector = () => new Float32Array([1, 0]);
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

test("reranks only authorized vector candidates and cites the original document", async () => {
  const a = library.add("a.md", "first choice");
  const b = library.add("b.md", "better choice");
  const hidden = library.add("hidden.md", "exact query");
  embed.mockImplementation(async (texts) =>
    texts.map((t) => (t === "better choice" ? new Float32Array([10, 10]) : vector())),
  );
  await library.addSources("other", [hidden]);
  await library.addSources("task", [a, b]);
  rank.mockResolvedValueOnce([-1, 2]);
  const hits = await manager.search("exact query");
  expect(query).toHaveBeenCalledTimes(1);
  expect(rank.mock.calls[0]?.[1]).toEqual(["first choice", "better choice"]);
  expect(hits.map((row) => row.path)).toEqual(["b.md", "a.md"]);
  expect(manager.read(hits[0]!.id)).toMatchObject({
    body: "better choice",
    documentId: b,
    line: 1,
    last: 1,
    unit: "line",
  });
});

test("skips zero vectors before reranking and keeps negative similarities", async () => {
  embed.mockImplementation(async (texts) =>
    texts.map((text) => new Float32Array([text === "zero" ? 0 : -1, 0])),
  );
  const zero = library.add("zero.md", "zero");
  const opposite = library.add("opposite.md", "opposite");
  await library.addSources("task", [zero, opposite]);
  const hits = await manager.search("query");
  expect(rank.mock.calls[0]?.[1]).toEqual(["opposite"]);
  expect(hits.map((hit) => hit.documentId)).toEqual([opposite]);
});

test("limits reranking and returns at most five results", async () => {
  const id = library.add("many", "example ".repeat(1700));
  await library.addSources("task", [id]);
  expect(await manager.search("hello")).toHaveLength(5);
  expect(rank.mock.calls[0]?.[1]).toHaveLength(30);
});

test("empty grants, cancellation and failures never substitute text matches", async () => {
  expect(await manager.search("match")).toEqual([]);
  expect(query).not.toHaveBeenCalled();
  await expect(manager.search(" ")).rejects.toThrow("Invalid");
  const id = library.add("a", "match");
  await library.addSources("task", [id]);
  await expect(manager.search("match", AbortSignal.abort())).rejects.toThrow();
  query.mockRejectedValueOnce(new Error("embedding error"));
  await expect(manager.search("match")).rejects.toThrow("embedding error");
  rank.mockResolvedValueOnce([NaN]);
  await expect(manager.search("match")).rejects.toThrow("Invalid reranking");
  vi.mocked(knowledgeModel).mockReturnValue(undefined);
  await expect(manager.search("match")).rejects.toThrow("models unavailable");
  await expect(library.addSources("other", [id])).rejects.toThrow("knowledge_models_required");
  expect(library.sources("other")).toEqual([]);
});

test("rechecks grants after both stages of asynchronous inference", async () => {
  const a = library.add("a", "match");
  await library.addSources("task", [a]);
  query.mockImplementationOnce(async () => {
    library.removeSources("task");
    return vector();
  });
  expect(await manager.search("match")).toEqual([]);
  expect(rank).not.toHaveBeenCalled();
  await library.addSources("task", [a]);
  rank.mockImplementationOnce(async () => {
    library.removeSources("task");
    return [1];
  });
  expect(await manager.search("match")).toEqual([]);
});

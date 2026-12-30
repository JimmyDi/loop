import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { knowledgeModel } from "../model-runtime";
import { libraryFile, withLibrary } from "./store";
import { knowledgeLimits } from "./limits";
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

test("returns the entire reranked passage including evidence near its end", async () => {
  const body = "context ".repeat(40) + String.fromCharCode(10) + "Reference 7812";
  const id = library.add("report.txt", body);
  await library.addSources("task", [id]);
  const [hit] = await manager.search("Reference 7812");
  expect(hit).toMatchObject({ preview: body, line: 1, last: 2 });
  expect(manager.read(hit!.id)?.body).toBe(hit!.preview);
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
  embed.mockImplementation(async (texts) =>
    texts.map((text) => (text === "short" ? vector() : new Float32Array([0, 1]))),
  );
  const id = library.add("many", "example ".repeat(1700));
  const others = Array.from({ length: 5 }, (_, i) => library.add(String(i), "short"));
  await library.addSources("task", [id, ...others]);
  expect(await manager.search("hello")).toHaveLength(5);
  expect(rank.mock.calls[0]?.[1]).toHaveLength(30);
});

test("keeps separate evidence across an unselected chunk on the same line", async () => {
  const { passageCharacters, overlapCharacters } = knowledgeLimits;
  const stride = passageCharacters - overlapCharacters;
  const body = Array.from({ length: 6 }, (_, i) => String(i).repeat(stride)).join("");
  const id = library.add("long.txt", body);
  await library.addSources("task", [id]);
  rank.mockImplementationOnce(async (_, texts) =>
    texts.map((text) => (Number(text[0]) === 2 ? -1 : Number(text[0]))),
  );
  const hits = await manager.search("query");
  expect(hits.map((hit) => hit.preview)).toEqual([
    body.slice(3 * stride),
    body.slice(0, stride + passageCharacters),
  ]);
  expect(manager.read(hits[0]!.id)?.body).toBe(body.slice(5 * stride));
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

test("reads a previous PDF import by page, preserving the original text line numbers", async () => {
  const documentId = library.add(
    "book.pdf",
    "Page 1\nCover\nPage 2\nContents\nPage 3\nDetails\nPage 4\nEnd",
  );
  await library.addSources("task", [documentId]);
  expect(library.sources("task", { includePages: true })).toMatchObject([
    { id: documentId, pageStarts: [1, 3, 5, 7], lines: 8 },
  ]);
  expect(manager.sources()[0]).not.toHaveProperty("pageStarts");
  await expect(manager.readPage(documentId, 1)).rejects.toThrow("Reimport");
  const hits = await manager.search("query");
  expect(hits.map((hit) => hit.line).sort()).toEqual([1, 3, 5, 7]);
  expect(hits.every((hit) => hit.last === hit.line + 1)).toBe(true);
  withLibrary(libraryFile(dir), (db) => db.exec("DROP TABLE document_structure"));
  expect(manager.outline(documentId)).toMatchObject({ kind: "page", pages: 4, lines: 8 });
  expect(manager.readRange({ documentId, startPage: 2, endPage: 3 })).toMatchObject({
    body: "Page 2\nContents\nPage 3\nDetails",
    line: 3,
    last: 6,
  });
  for (const invalid of [
    { startPage: 0 },
    { startPage: 2, endPage: 1 },
    { startPage: 1, startLine: 2 },
    { startPage: 5 },
    { startLine: 9 },
    { startLine: 1.5 },
  ]) {
    expect(() => manager.readRange({ documentId, ...invalid })).toThrow();
  }
});

test("paginates long outlines and reads long lines without splitting a Unicode character", async () => {
  const headings = Array.from({ length: 26 }, (_, i) => "## Section " + i).join("\n");
  const long = "x".repeat(11999) + "📖" + "end";
  const documentId = library.add(
    "notes.md",
    "# Title\n~~~\n# Code\n~~~\n" + headings + "\n" + long,
  );
  await library.addSources("task", [documentId]);
  const outline = manager.outline(documentId);
  expect(outline.total).toBe(27);
  expect(outline.entries[0]).toMatchObject({ title: "Title", line: 1, last: 31 });
  expect(manager.outline(documentId, outline.nextOffset).entries.map((e) => e.title)).toEqual([
    "Section 24",
    "Section 25",
  ]);
  const first = manager.readRange({ documentId, startLine: 31 });
  expect(first.nextOffset).toBe(11999);
  const second = manager.readRange({ documentId, startLine: 31, offset: first.nextOffset });
  expect(second.nextOffset).toBeUndefined();
  expect(first.body + second.body).toBe(long);
  expect(query).not.toHaveBeenCalled();
});

test("sqlite-vec searches stored Float32 blobs without re-embedding or ranking invalid rows", async () => {
  const id = library.add("vectors", "vector data ".repeat(270));
  await library.addSources("task", [id]);
  withLibrary(libraryFile(dir), (db) => {
    const rows = db.prepare("SELECT id FROM passages WHERE document=?").all(id);
    const update = db.prepare("UPDATE passages SET vector=?,body=? WHERE id=?");
    const values = [[-3, -4], [4, -3], [1, 0], [6, 8], [0, 0], [1, NaN], [Infinity, 0], [1]];
    rows.forEach((row, i) => update.run(new Float32Array(values[i] ?? [0, 0]), String(i), row.id!));
  });
  embed.mockClear();
  const reopened = new KnowledgeManager("task", dir);
  query.mockResolvedValueOnce(new Float32Array([0, 3, 4, 0]).subarray(1, 3));
  await reopened.search("direction");
  expect(rank.mock.calls[0]?.[1]).toEqual(["3", "2", "1", "0"]);
  expect(embed).not.toHaveBeenCalled();
  for (const values of [[], [0, 0], [NaN, 1], [1, Infinity]]) {
    query.mockResolvedValueOnce(new Float32Array(values));
    await expect(reopened.search("invalid")).rejects.toThrow("Invalid query embedding");
  }
  expect(rank).toHaveBeenCalledTimes(1);
});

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

test("shares an index across tasks without sharing authorization", async () => {
  const id = library.add("guide.md", "body");
  const other = new KnowledgeManager("other", dir);
  await Promise.all([library.addSources("task", [id, id]), library.addSources("second", [id])]);
  expect(embed).toHaveBeenCalledTimes(1);
  const passage = String((await manager.search("query"))[0]?.id);
  expect(other.read(passage)).toBeUndefined();
  library.rename(id, "renamed.md");
  library.remove([id], true);
  expect(manager.read(passage)).toMatchObject({ path: "renamed.md", body: "body" });
  library.moveSources("second", "other");
  library.removeSources("task", [id]);
  expect(manager.read(passage)).toBeUndefined();
  expect(other.read(passage)).toBeDefined();
  library.remove([id], false);
  expect(other.sources()).toEqual([]);
  expect(other.read(passage)).toBeUndefined();
});

test("selection is atomic even on cancellation, missing documents and concurrent deletion", async () => {
  const a = library.add("a", "first");
  const b = library.add("b", "second");
  await expect(library.addSources("task", [a, "missing"])).rejects.toThrow("Unknown");
  await expect(library.addSources("task", [a], AbortSignal.abort())).rejects.toThrow();
  expect(embed).not.toHaveBeenCalled();
  embed.mockImplementationOnce(async () => {
    library.remove([a], false);
    return [vector()];
  });
  await expect(library.addSources("task", [a, b])).rejects.toThrow();
  await library.addSources("other", [b]);
  expect(manager.sources()).toEqual([]);
});

test("a changed embedding identity replaces derived passages and retains task links", async () => {
  const id = library.add("guide.md", "body");
  await library.addSources("task", [id]);
  const old = String((await manager.search("query"))[0]?.id);
  vi.mocked(knowledgeModel).mockReturnValue({ ...model, id: "new" });
  expect(manager.read(old)).toBeUndefined();
  await library.addSources("other", [id]);
  expect(manager.sources()).toEqual([{ id, name: "guide.md", ready: true }]);
  expect(String((await manager.search("query"))[0]?.id)).not.toBe(old);
  expect(embed).toHaveBeenCalledTimes(2);
});

import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { KnowledgeLibrary } from "./library";

test("a new library starts empty and retains added documents on reopen", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const library = new KnowledgeLibrary(dir);
    expect(library.list()).toEqual([]);
    const id = library.add("guide.md", "Example");
    const reopened = new KnowledgeLibrary(dir);
    expect(reopened.list()).toEqual([expect.objectContaining({ id, name: "guide.md" })]);
    expect(reopened.sources("task")).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("renaming and opening documents preserve their IDs and creation order", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const store = new KnowledgeLibrary(dir);
    const a = store.add("about.md", "文档检索功能");
    const b = store.add("about.md", "unrelated");
    expect(new KnowledgeLibrary(dir).list("检索")).toEqual([]);
    expect(store.list("ABOUT")).toHaveLength(2);
    expect(store.rename(a, "guide.md")).toBe(true);
    const documents = store.list();
    expect(documents.map((item) => item.id)).toEqual([b, a]);
    expect(store.list("guide")).toEqual([documents[1]]);
    expect(store.open(a)).toEqual({ name: "guide.md", text: "文档检索功能" });
    expect(store.list()).toEqual(documents);
    expect(() => store.add("../notes", "text")).toThrow();
    expect(() => store.add("notes", "\0")).toThrow();
    expect(() =>
      store.add("large", "a".repeat(KnowledgeLibrary.limits.documentBytes + 1)),
    ).toThrow();
    expect(() => Reflect.apply(store.remove, store, [[a], true])).toThrow("Invalid selection");
    expect(store.list()).toEqual(documents);
    store.remove([a, b]);
    expect(store.list()).toEqual([]);
    expect(store.open(a)).toBeUndefined();
    store.add("new.md", "other");
    expect(store.list("检索")).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

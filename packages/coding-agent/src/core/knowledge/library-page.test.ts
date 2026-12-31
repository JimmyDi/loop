import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";

import { KnowledgeLibrary } from "./library";
import { libraryFile, withLibrary } from "./store";

test("defaults to 50 rows while list still returns every matching document", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const library = new KnowledgeLibrary(root);
    for (let i = 0; i < 51; i++) library.add("Note " + i, "body");
    const first = library.page();
    const last = library.page({ cursor: first.nextCursor });
    expect(first.documents).toHaveLength(50);
    expect(first.total).toBe(51);
    expect(last.documents).toHaveLength(1);
    expect(last.nextCursor).toBeUndefined();
    expect([...first.documents, ...last.documents]).toEqual(library.list());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("seeks through equal timestamps in either direction, even if the anchor was deleted", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const library = new KnowledgeLibrary(root);
    const ids = ["Match a", "other", "Match b", "Match c", "Match d"].map((name) =>
      library.add(name, "match in body"),
    );
    withLibrary(libraryFile(root), (db) => db.exec("UPDATE library SET created=20"));
    const query = { search: " MATCH ", limit: 2 };
    const first = library.page(query);
    expect(first).toMatchObject({
      total: 4,
      pageSize: 2,
      documents: [{ id: ids[4] }, { id: ids[3] }],
    });
    expect(first.nextCursor).toBeTruthy();
    const asc = library.page({ ...query, ascending: true });
    expect(asc.documents.map((doc) => doc.id)).toEqual([ids[0], ids[2]]);
    const second = library.page({ ...query, ascending: true, cursor: asc.nextCursor });
    expect(second.documents.map((doc) => doc.id)).toEqual([ids[3], ids[4]]);
    expect(second.nextCursor).toBeUndefined();
    library.remove([ids[3]!]);
    library.add("Match new", "new");
    const last = library.page({ ...query, cursor: first.nextCursor });
    expect(last.documents.map((doc) => doc.id)).toEqual([ids[2], ids[0]]);
    expect(last.nextCursor).toBeUndefined();
    expect(library.list()).toHaveLength(5);
    expect(library.indexStatuses([ids[3]!, ids[4]!])).toEqual([{ id: ids[4], ready: false }]);
    expect(() => library.page({ cursor: "1:2:3" })).toThrow("invalid_cursor");
    expect(() => library.page({ cursor: "1:99999999999999999" })).toThrow("invalid_cursor");
    expect(() => library.page({ limit: 0 })).toThrow("invalid_limit");
    expect(() => library.page({ limit: 501 })).toThrow("invalid_limit");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("excludes failed indexes before counting and seeking without removing stored documents", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const library = new KnowledgeLibrary(root);
    const ids = ["Note A", "Note B", "Note C", "Note D", "Other"].map((name) =>
      library.add(name, "body"),
    );
    withLibrary(libraryFile(root), (db) => {
      const insert = db.prepare(
        "INSERT INTO indexes(document,model,generation,done,total,failed) VALUES(?, 'test', 'one', 0, 2, ?)",
      );
      insert.run(ids[1]!, 1);
      insert.run(ids[2]!, 0);
    });
    const options = { search: "note", limit: 2, ascending: true, excludeFailed: true };
    const first = library.page(options);
    expect(first.total).toBe(3);
    expect(first.documents.map((doc) => doc.id)).toEqual([ids[0], ids[2]]);
    const next = library.page({ ...options, cursor: first.nextCursor });
    expect(next.total).toBe(3);
    expect(next.documents.map((doc) => doc.id)).toEqual([ids[3]]);
    expect(next.nextCursor).toBeUndefined();
    expect(library.page({ excludeFailed: true, search: "Note B" }).total).toBe(0);
    expect(library.page().total).toBe(5);
    expect(library.open(ids[1]!)?.text).toBe("body");
    withLibrary(libraryFile(root), (db) => db.exec("UPDATE indexes SET failed=0"));
    expect(library.page(options).total).toBe(4);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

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

import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { load } from "sqlite-vec";
import { tokens } from "./documents";

export const openStore = (file: string, vector = false) => {
  const setup = !existsSync(file);
  if (setup) mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file, { allowExtension: vector });
  try {
    if (vector) {
      load(db);
      db.enableLoadExtension(false);
    }
    db.exec("PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON;");
    db.exec(
      "CREATE TABLE IF NOT EXISTS bases(id TEXT PRIMARY KEY,source TEXT UNIQUE,enabled INTEGER,model TEXT,revision INTEGER);" +
        "CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY,base TEXT REFERENCES bases ON DELETE CASCADE,path TEXT,hash TEXT,unit TEXT,UNIQUE(base,path));" +
        "CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY AUTOINCREMENT,doc INTEGER REFERENCES docs ON DELETE CASCADE,line INTEGER,last INTEGER,body TEXT,vector BLOB);" +
        "CREATE INDEX IF NOT EXISTS chunk_doc ON chunks(doc);" +
        "CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5(words);" +
        "CREATE TRIGGER IF NOT EXISTS drop_terms AFTER DELETE ON chunks BEGIN DELETE FROM terms WHERE rowid=old.id; END;",
    );
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
};

export const enabledChunks =
  " FROM chunks c JOIN docs d ON d.id=c.doc JOIN bases b ON b.id=d.base AND b.enabled=1 ";

export const retrieve = (db: DatabaseSync, query: string, model: string, vector?: Float32Array) => {
  const scores = new Map<number, number>();
  const add = (rows: Record<string, unknown>[]) =>
    rows.forEach(({ id }, i) =>
      scores.set(Number(id), (scores.get(Number(id)) ?? 0) + 1 / (61 + i)),
    );
  const expression = [...new Set(tokens(query))]
    .slice(0, 32)
    .map((word) => '"' + word + '"')
    .join(" OR ");
  if (expression)
    add(
      db
        .prepare(
          "SELECT c.id" +
            enabledChunks +
            "JOIN terms ON terms.rowid=c.id WHERE terms MATCH ? ORDER BY rank LIMIT 30",
        )
        .all(expression),
    );
  if (vector)
    add(
      db
        .prepare(
          "SELECT c.id" +
            enabledChunks +
            "WHERE b.model=? AND c.vector IS NOT NULL ORDER BY vec_distance_cosine(c.vector,?) LIMIT 30",
        )
        .all(model, vector),
    );
  const preview = db.prepare(
    "SELECT c.id, d.path,d.unit,c.line,c.last,substr(c.body,1,480) AS preview" +
      enabledChunks +
      "WHERE c.id=?",
  );
  return [...scores]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => preview.get(id));
};

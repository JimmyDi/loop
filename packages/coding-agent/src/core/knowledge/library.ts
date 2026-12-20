import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getAgentDir } from "../../config";
import { readDocx } from "../tools/readers/docx";
import { tokens } from "./documents";

const maxSize = 4 * 1024 * 1024;

const cleanName = (name: string) => {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 240 || /[\x00-\x1f\x7f/\\]/.test(trimmed))
    throw new Error("Invalid document name");
  return trimmed;
};

export class KnowledgeLibrary {
  private readonly directory: string;

  constructor(agentDir = getAgentDir()) {
    this.directory = join(agentDir, "knowledge");
  }

  private use<T>(work: (db: DatabaseSync) => T) {
    const db = new DatabaseSync(join(this.baseDirectory(), "library.db"));
    try {
      db.exec(
        "PRAGMA busy_timeout=3000;" +
          "CREATE TABLE IF NOT EXISTS library (id TEXT PRIMARY KEY, name TEXT, body TEXT, size INTEGER, created INTEGER, viewed INTEGER);" +
          "CREATE VIRTUAL TABLE IF NOT EXISTS library_terms USING fts5(words);" +
          "CREATE TRIGGER IF NOT EXISTS remove_terms AFTER DELETE ON library BEGIN DELETE FROM library_terms WHERE rowid=old.rowid; END;",
      );
      return work(db);
    } finally {
      db.close();
    }
  }

  list(search = "") {
    const query = search.trim().slice(0, 256);
    const words = tokens(query)
      .slice(0, 16)
      .map((word) => '"' + word + '"')
      .join(" AND ");
    return this.use((db) =>
      db
        .prepare(
          "SELECT id,name,size,created,viewed FROM library WHERE instr(lower(name),lower(?))>0" +
            (words
              ? " OR rowid IN (SELECT rowid FROM library_terms WHERE library_terms MATCH ?)"
              : "") +
            " ORDER BY created DESC",
        )
        .all(query, ...(words ? [words] : []))
        .map((row) => ({
          id: String(row.id),
          name: String(row.name),
          size: Number(row.size),
          created: Number(row.created),
          viewed: row.viewed === null ? null : Number(row.viewed),
        })),
    );
  }

  add(name: string, text: string) {
    const size = Buffer.byteLength(text);
    if (
      !text.trim() ||
      size > maxSize ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/u.test(text)
    )
      throw new Error("Invalid document content");
    const id = randomUUID();
    const now = Date.now();
    const title = cleanName(name);
    const words: string[] = [];
    for (let start = 0; start < text.length; start += 8192) {
      words.push(tokens(text.slice(start, start + 8192)).join(" "));
    }
    this.use((db) => {
      db.exec("BEGIN IMMEDIATE");
      const row = db
        .prepare("INSERT INTO library VALUES (?,?,?,?,?,?)")
        .run(id, title, text, size, now, now);
      db.prepare("INSERT INTO library_terms(rowid,words) VALUES(?,?)").run(
        row.lastInsertRowid,
        words.join(" "),
      );
      db.exec("COMMIT");
    });
    return id;
  }

  async importWord(name: string, bytes: Uint8Array, signal: AbortSignal) {
    if (bytes.length > maxSize) throw new Error("Document too large");
    const temp = await mkdtemp(join(this.baseDirectory(), "import-"));
    try {
      const path = join(temp, "source.docx");
      await writeFile(path, bytes, { signal });
      const text = await readDocx(path, signal);
      signal.throwIfAborted();
      return this.add(name, text);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }

  private baseDirectory() {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    return this.directory;
  }

  open(id: string) {
    const row = this.use((db) =>
      db.prepare("UPDATE library SET viewed=? WHERE id=? RETURNING name, body").get(Date.now(), id),
    );
    if (row) return { name: String(row.name), text: String(row.body) };
  }

  rename(id: string, name: string) {
    return this.use(
      (db) =>
        db.prepare("UPDATE library SET name=? WHERE id=?").run(cleanName(name), id).changes > 0,
    );
  }

  remove(ids: string[], recentOnly: boolean) {
    if (!ids.length || ids.length > 500) throw new Error("Invalid selection");
    const sql = recentOnly ? "UPDATE library SET viewed=NULL" : "DELETE FROM library";
    this.use((db) =>
      db.prepare(sql + " WHERE id IN (" + ids.map(() => "?").join(",") + ")").run(...ids),
    );
  }
}

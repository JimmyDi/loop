import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { capacity, type DiagnosticRecord, project, lifetime, uuid } from "./record";

export type Link = { traceId: string; created: number; generation?: string };

// A separate database can accept terminal checkpoints while events.sqlite has a writer.
export class TerminalCheckpoints {
  constructor(private readonly file: string) {}

  private use(work: (db: DatabaseSync) => void, trim = false) {
    const db = new DatabaseSync(this.file);
    try {
      db.exec(
        "PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS checkpoints(id TEXT PRIMARY KEY,created INTEGER,body TEXT);" +
          "CREATE TABLE IF NOT EXISTS pending_links(document TEXT PRIMARY KEY,traceId TEXT,created INTEGER,generation TEXT)",
      );
      work(db);
      if (trim)
        for (const table of ["pending_links", "checkpoints"])
          db.prepare(
            "DELETE FROM " +
              table +
              " WHERE rowid IN (SELECT rowid FROM " +
              table +
              " ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET ?)",
          ).run(capacity);
    } finally {
      db.close();
    }
  }

  // One owner per document, chosen at association time, independently of terminal writes.
  saveLink(document: string, link: Link) {
    try {
      this.use(
        (db) =>
          db
            .prepare("INSERT OR REPLACE INTO pending_links VALUES(?,?,?,?)")
            .run(document, link.traceId, link.created, link.generation ?? null),
        true,
      );
    } catch {
      /* Keep the in-memory association when both databases are unavailable. */
    }
  }

  removeLink(document: string, link: Link) {
    if (existsSync(this.file))
      this.use((db) =>
        db
          .prepare("DELETE FROM pending_links WHERE document=? AND traceId=? AND created=?")
          .run(document, link.traceId, link.created),
      );
  }

  readLinks() {
    const links = new Map<string, Link>();
    if (existsSync(this.file))
      this.use((db) => {
        // Expired owners still have to retire the superseded link in the main database.
        for (const { document, traceId, created, generation } of db
          .prepare("SELECT * FROM pending_links WHERE created<=?")
          .iterate(Date.now())) {
          if (
            uuid(document) &&
            uuid(traceId) &&
            typeof created === "number" &&
            Number.isSafeInteger(created) &&
            (generation === null || uuid(generation))
          )
            links.set(document, { traceId, created, generation: generation ?? undefined });
        }
      });
    return links;
  }

  save(row: DiagnosticRecord) {
    if (row.result === "running") return;
    try {
      this.use(
        (db) =>
          db
            .prepare("INSERT OR REPLACE INTO checkpoints VALUES(?,?,?)")
            .run(row.traceId, row.created, JSON.stringify(row)),
        true,
      );
    } catch {
      /* The in-memory report is still available. */
    }
  }

  remove(id: string) {
    if (existsSync(this.file))
      this.use((db) => db.prepare("DELETE FROM checkpoints WHERE id=?").run(id));
  }

  clear() {
    if (existsSync(this.file))
      this.use((db) =>
        db.exec("BEGIN IMMEDIATE; DELETE FROM pending_links; DELETE FROM checkpoints; COMMIT"),
      );
  }

  purge() {
    if (existsSync(this.file))
      this.use((db) => {
        const cutoff = Date.now() - lifetime;
        db.prepare("DELETE FROM checkpoints WHERE created<=?").run(cutoff);
      });
  }

  read() {
    const rows: DiagnosticRecord[] = [];
    if (existsSync(this.file))
      this.use((db) => {
        for (const item of db
          .prepare("SELECT * FROM checkpoints WHERE created>?")
          .iterate(Date.now() - lifetime)) {
          try {
            const row = project(JSON.parse(String(item.body)));
            if (
              row.result !== "running" &&
              row.traceId === item.id &&
              row.created === item.created &&
              row.created <= Date.now()
            )
              rows.push(row);
          } catch {
            /* Ignore invalid snapshots. */
          }
        }
      });
    return rows;
  }
}

import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Attempt } from "./attempt";
import { capacity, type DiagnosticRecord, lifetime, project, uuid } from "./record";
import { type Link, TerminalCheckpoints } from "./terminal";
import { DiagnosticTrace } from "./trace";

const receipts =
  "CREATE TABLE IF NOT EXISTS applied_links(document TEXT PRIMARY KEY,traceId TEXT,created INTEGER)";

const hasReceipts = (db: DatabaseSync) =>
  db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='applied_links'").get();

export class DiagnosticStore {
  private timer?: NodeJS.Timeout;
  private readonly checkpoints?: TerminalCheckpoints;
  private readonly file: string;
  constructor(private readonly root?: string) {
    if (root)
      this.checkpoints = new TerminalCheckpoints(join(root, "diagnostics", "terminal.sqlite"));
    this.file = root ? join(root, "diagnostics", "events.sqlite") : "";
  }
  private use<T>(work: (db: DatabaseSync) => T) {
    if (!this.root) throw new Error("diagnostics_disabled");
    mkdirSync(join(this.root, "diagnostics"), { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(this.file);
    try {
      db.exec(
        "PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,created INTEGER,body TEXT); CREATE TABLE IF NOT EXISTS current_attempts(document TEXT PRIMARY KEY, traceId TEXT, created INTEGER, generation TEXT)",
      );
      return work(db);
    } finally {
      db.close();
    }
  }
  private recovery?: { traces: Set<string>; documents: Set<string> };
  private epoch = 0;
  private retry?: NodeJS.Timeout;
  private readonly pending = new Map<string, DiagnosticRecord>();

  private readonly links = new Map<string, Link>();

  private link(document: string, link: Link) {
    const previous = this.links.get(document);
    this.links.set(document, link);
    if (this.links.size > capacity) this.links.delete(this.links.keys().next().value!);
    if (!this.root) return;
    try {
      this.use((db) => {
        // Commit the replay receipt with the owner. Cleanup in the other database may fail.
        if (previous) {
          db.exec("BEGIN IMMEDIATE;" + receipts);
          db.prepare("INSERT OR REPLACE INTO applied_links VALUES(?,?,?)").run(
            document,
            previous.traceId,
            previous.created,
          );
        }
        if (link.created <= Date.now() - lifetime) {
          db.prepare("DELETE FROM current_attempts WHERE document=?").run(document);
        } else
          db.prepare("INSERT OR REPLACE INTO current_attempts VALUES (?,?,?,?)").run(
            document,
            link.traceId,
            link.created,
            link.generation ?? null,
          );
        if (previous) db.exec("COMMIT");
      });
      if (previous) this.acknowledge(document, previous);
      this.links.delete(document);
    } catch {
      if (previous !== link) this.checkpoints?.saveLink(document, link);
      this.schedule();
    }
  }

  private acknowledge(document: string, link: Link) {
    try {
      this.checkpoints?.removeLink(document, link);
      this.use((db) =>
        db
          .prepare("DELETE FROM applied_links WHERE document=? AND traceId=? AND created=?")
          .run(document, link.traceId, link.created),
      );
    } catch {
      /* The receipt prevents another replay on restart. */
    }
  }

  current(document: string, expected: { generation?: string; traceId?: string } = {}) {
    this.flush();
    let link = this.links.get(document);
    if (!link && existsSync(this.file)) {
      try {
        const item = this.use((db) =>
          db
            .prepare("SELECT * FROM current_attempts WHERE document=? AND created>?")
            .get(document, Date.now() - lifetime),
        );
        if (item)
          link = {
            traceId: String(item.traceId),
            generation: item.generation === null ? undefined : String(item.generation),
            created: Number(item.created),
          };
      } catch {
        return;
      }
    }
    if (
      !link ||
      link.created <= Date.now() - lifetime ||
      (expected.traceId !== undefined && expected.traceId !== link.traceId) ||
      (expected.generation !== undefined && expected.generation !== link.generation)
    )
      return;
    const row = this.list(link.traceId)[0];
    return row?.created === link.created ? row : undefined;
  }

  private enqueue(row: DiagnosticRecord) {
    this.pending.set(row.traceId, row);
    if (this.pending.size > capacity) this.pending.delete(this.pending.keys().next().value!);
  }
  private persist(row: DiagnosticRecord) {
    if (!this.root) {
      this.enqueue(row);
      return;
    }
    try {
      this.use((db) => {
        db.prepare(
          "INSERT INTO events VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET created=excluded.created, body=excluded.body WHERE events.created=excluded.created OR events.created<=?",
        ).run(row.traceId, row.created, JSON.stringify(row), Date.now() - lifetime);
        if (row.result !== "running" || row.stage === "validation") {
          db.prepare(
            "DELETE FROM events WHERE rowid IN (SELECT rowid FROM events ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET ?)",
          ).run(capacity);
          db.prepare(
            "DELETE FROM current_attempts WHERE rowid IN (SELECT rowid FROM current_attempts ORDER BY rowid DESC LIMIT -1 OFFSET ?)",
          ).run(capacity);
        }
      });
      if (this.pending.has(row.traceId)) this.checkpoints?.remove(row.traceId);
      this.pending.delete(row.traceId);
    } catch {
      if (this.pending.get(row.traceId) !== row) this.checkpoints?.save(row);
      this.enqueue(row);
      this.schedule();
    }
  }
  private schedule() {
    if (!this.retry)
      this.retry = setTimeout(() => {
        this.retry = undefined;
        this.flush();
      }, 1000).unref();
  }

  private flush() {
    for (const [document, link] of this.links) {
      if (this.root) this.link(document, link);
      else if (link.created <= Date.now() - lifetime) this.links.delete(document);
    }
    for (const [id, row] of this.pending) {
      if (row.created <= Date.now() - lifetime) this.pending.delete(id);
      else this.persist(row);
    }
  }

  start(input: Attempt) {
    this.recover();
    const epoch = this.epoch;
    return new DiagnosticTrace(
      uuid(input.traceId) && this.list(input.traceId).length
        ? { ...input, traceId: undefined }
        : input,
      (row) => {
        this.recovery?.traces.add(row.traceId);
        if (row.result === "running" && row.stage !== "validation" && this.root) {
          this.enqueue(row);
          this.schedule();
        } else this.persist(row);
      },
      () => epoch === this.epoch,
      (document, row, generation) => {
        this.recovery?.documents.add(document);
        this.link(document, { traceId: row.traceId, created: row.created, generation });
      },
    );
  }

  list(id?: string) {
    return this.records(id, false);
  }

  private records(id: string | undefined, requireRead: boolean) {
    this.flush();
    const rows: DiagnosticRecord[] = [];
    try {
      if (existsSync(this.file))
        this.use((db) => {
          for (const item of db
            .prepare(
              "SELECT * FROM events WHERE created>? AND (? IS NULL OR id=?) ORDER BY created DESC,rowid DESC",
            )
            .iterate(Date.now() - lifetime, id ?? null, id ?? null)) {
            try {
              const row = project(JSON.parse(String(item.body)));
              if (
                row.traceId === item.id &&
                row.created === item.created &&
                row.created <= Date.now()
              )
                rows.push(row);
            } catch {
              /* Discard malformed records. */
            }
          }
        });
    } catch (error) {
      if (requireRead) throw error;
      // A storage outage must still allow access to unsaved reports.
    }
    const saved = rows.filter((row) => !this.pending.has(row.traceId));
    for (const row of this.pending.values())
      if (id === undefined || id === row.traceId) saved.unshift(project(row));
    return saved.sort((a, b) => b.created - a.created).slice(0, capacity);
  }
  clear() {
    if (existsSync(this.file))
      this.use((db) =>
        db.exec(
          "BEGIN IMMEDIATE; DROP TABLE IF EXISTS applied_links; DELETE FROM current_attempts; DELETE FROM events; COMMIT",
        ),
      );
    this.checkpoints?.clear();
    this.epoch++;
    this.recovery = undefined;
    this.pending.clear();
    this.links.clear();
    clearTimeout(this.retry);
    this.retry = undefined;
  }
  maintain() {
    this.close();
    if (!this.root) return;
    const purge = () => {
      try {
        this.checkpoints?.purge();
        if (existsSync(this.file))
          this.use((db) => {
            if (hasReceipts(db)) {
              for (const row of db.prepare("SELECT * FROM applied_links").all()) {
                this.acknowledge(String(row.document), {
                  traceId: String(row.traceId),
                  created: Number(row.created),
                });
              }
            }
            const cutoff = Date.now() - lifetime;
            db.prepare("DELETE FROM current_attempts WHERE created<=?").run(cutoff);
            db.prepare("DELETE FROM events WHERE created<=?").run(cutoff);
          });
      } catch {
        /* Retry on the next sweep. */
      }
    };
    this.recovery = { traces: new Set(), documents: new Set() };
    const sweep = () => {
      purge();
      this.recover();
    };
    sweep();
    this.timer = setInterval(sweep, 3600000).unref();
  }

  private recover() {
    const startup = this.recovery;
    if (!startup) return;
    try {
      for (const [document, link] of this.checkpoints?.readLinks() ?? []) {
        const applied = this.use(
          (db) =>
            hasReceipts(db) &&
            db
              .prepare("SELECT 1 FROM applied_links WHERE document=? AND traceId=? AND created=?")
              .get(document, link.traceId, link.created),
        );
        if (applied || startup.documents.has(document)) this.acknowledge(document, link);
        else this.links.set(document, link);
      }
      for (const row of this.checkpoints?.read() ?? [])
        if (!startup.traces.has(row.traceId)) this.enqueue(row);
      for (const row of this.records(undefined, true)) {
        if (row.result !== "running" || startup.traces.has(row.traceId)) continue;
        row.result = "failed";
        row.code = "interrupted";
        row.stages[row.stage].status = "failed";
        // Retry this startup snapshot only, never rescan live attempts for interruptions.
        this.persist(project(row));
      }
      this.recovery = undefined;
    } catch {
      // Keep startup recovery pending until both databases can be read.
    }
  }
  close() {
    clearInterval(this.timer);
    this.flush();
    clearTimeout(this.retry);
    this.retry = undefined;
  }
}

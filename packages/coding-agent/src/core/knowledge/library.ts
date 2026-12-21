import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getAgentDir } from "../../config";
import { readDocx } from "../tools/readers/docx";
import { knowledgeModel } from "../model-runtime";
import { libraryFile, withLibrary } from "./store";
import { indexSelection, indexStatus } from "./library-sources";
import { pauseEmbedding } from "./embedding-jobs";
import { knowledgeLimits, type IndexingMode } from "./limits";

const cleanName = (name: string) => {
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed.length > knowledgeLimits.nameCharacters ||
    /[\x00-\x1f\x7f/\\]/.test(trimmed)
  )
    throw new Error("Invalid document name");
  return trimmed;
};

export class KnowledgeLibrary {
  static readonly limits = Object.freeze({
    documentBytes: knowledgeLimits.documentBytes,
    nameCharacters: knowledgeLimits.nameCharacters,
    documents: knowledgeLimits.documents,
  });

  private readonly file: string;

  constructor(private readonly agentDir = getAgentDir()) {
    this.file = libraryFile(agentDir);
  }

  private use<T>(work: (db: DatabaseSync) => T) {
    return withLibrary(this.file, work);
  }

  list(search = "") {
    const query = search.trim().slice(0, knowledgeLimits.nameCharacters);
    const provider = knowledgeModel(this.agentDir);
    return this.use((db) => {
      const rows = db
        .prepare(
          "SELECT id,name,size,created,viewed FROM library WHERE instr(lower(name),lower(?))>0 ORDER BY created DESC",
        )
        .all(query);
      return rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        size: Number(row.size),
        created: Number(row.created),
        viewed: row.viewed === null ? null : Number(row.viewed),
        ...indexStatus(db, this.file, String(row.id), provider),
      }));
    });
  }

  retryIndex(id: string) {
    const provider = knowledgeModel(this.agentDir);
    if (!provider) throw new Error("knowledge_models_required");
    return this.use((db) => indexStatus(db, this.file, id, provider, true));
  }

  add(name: string, text: string) {
    return this.insert(name, text, "line");
  }

  private insert(name: string, text: string, unit: string) {
    const size = Buffer.byteLength(text);
    if (
      !text.trim() ||
      size > knowledgeLimits.documentBytes ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/u.test(text)
    )
      throw new Error("Invalid document content");
    const id = randomUUID();
    const now = Date.now();
    const title = cleanName(name);
    this.use((db) =>
      db
        .prepare(
          "INSERT INTO library(id,name,body,size,created,viewed,unit) VALUES (?,?,?,?,?,?,?)",
        )
        .run(id, title, text, size, now, now, unit),
    );
    const provider = knowledgeModel(this.agentDir);
    if (provider) this.use((db) => indexStatus(db, this.file, id, provider));
    return id;
  }

  async importWord(name: string, bytes: Uint8Array, signal: AbortSignal) {
    if (bytes.length > knowledgeLimits.documentBytes) throw new Error("Document too large");
    const directory = dirname(this.file);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temp = await mkdtemp(join(directory, "import-"));
    try {
      const path = join(temp, "source.docx");
      await writeFile(path, bytes, { signal });
      const text = await readDocx(path, signal);
      signal.throwIfAborted();
      return this.insert(name, text, "paragraph");
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }

  open(id: string) {
    const row = this.use((db) =>
      db.prepare("UPDATE library SET viewed=? WHERE id=? RETURNING name, body").get(Date.now(), id),
    );
    if (row) return { name: String(row.name), text: String(row.body) };
  }

  rename(id: string, name: string) {
    return this.use(
      (db) => !!db.prepare("UPDATE library SET name=? WHERE id=?").run(cleanName(name), id).changes,
    );
  }

  sources(session: string) {
    if (!session || !existsSync(this.file)) return [];
    return this.use((db) => {
      const rows = db
        .prepare(
          "SELECT l.id,l.name FROM library_sources s JOIN library l ON l.id=s.document WHERE s.session=? ORDER BY l.name,l.id",
        )
        .all(session);
      if (!rows.length) return [];
      const provider = knowledgeModel(this.agentDir);
      return rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        ...indexStatus(db, this.file, String(row.id), provider),
      }));
    });
  }

  async addSources(
    session: string,
    ids: string[],
    signal = new AbortController().signal,
    mode: IndexingMode = "wait",
  ) {
    if (!session || !ids.length || ids.length > knowledgeLimits.documents)
      throw new Error("Invalid selection");
    await indexSelection(
      this.file,
      session,
      ids,
      knowledgeModel(this.agentDir),
      signal,
      mode === "background",
    );
  }

  removeSources(session: string, ids?: string[]) {
    if (!existsSync(this.file) || ids?.length === 0) return;
    if (!session || (ids && ids.length > knowledgeLimits.documents))
      throw new Error("Invalid selection");
    this.use((db) => {
      db.prepare(
        "DELETE FROM library_sources WHERE session=?" +
          (ids ? " AND document IN (" + ids.map(() => "?").join(",") + ")" : ""),
      ).run(session, ...(ids ?? []));
    });
  }

  moveSources(from: string, to: string) {
    if (!from || !to || from === to) throw new Error("Invalid task");
    if (existsSync(this.file))
      this.use((db) =>
        db.prepare("UPDATE library_sources SET session=? WHERE session=?").run(to, from),
      );
  }

  remove(ids: string[], recentOnly: boolean) {
    if (!ids.length || ids.length > knowledgeLimits.documents) throw new Error("Invalid selection");
    const sql = recentOnly ? "UPDATE library SET viewed=NULL" : "DELETE FROM library";
    this.use((db) =>
      db.prepare(sql + " WHERE id IN (" + ids.map(() => "?").join(",") + ")").run(...ids),
    );
    if (!recentOnly) for (const id of ids) pauseEmbedding(this.file, id);
  }
}

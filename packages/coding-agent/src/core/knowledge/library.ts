import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { getAgentDir } from "../../config";
import { extractUpload } from "./import-file";
import { knowledgeModel } from "../model-runtime";
import { countLines, inferStructure, type Structure } from "./structure";
import { libraryFile, transaction, withLibrary } from "./store";
import { indexSelection, indexStatus } from "./library-sources";
import { libraryQueries, type LibraryPageOptions } from "./library-page";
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
    uploadBytes: knowledgeLimits.uploadBytes,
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
    return this.use((db) => this.queries(db).read({ search }).documents);
  }

  private queries(db: DatabaseSync) {
    return libraryQueries(db, this.file, knowledgeModel(this.agentDir));
  }

  page({ limit = 50, ...options }: LibraryPageOptions = {}) {
    return this.use((db) => this.queries(db).read({ ...options, limit }));
  }

  indexStatuses(ids: string[]) {
    return this.use((db) => this.queries(db).statuses(ids));
  }

  retryIndex(id: string) {
    const provider = knowledgeModel(this.agentDir);
    if (!provider) throw new Error("knowledge_models_required");
    return this.use((db) => indexStatus(db, this.file, id, provider, { retry: true }));
  }

  add(name: string, text: string) {
    return this.insert(name, text, "line");
  }

  private insert(name: string, text: string, unit: string, structure?: Structure) {
    const size = Buffer.byteLength(text);
    if (
      !text.trim() ||
      size > knowledgeLimits.documentBytes ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/u.test(text)
    )
      throw new Error("Invalid document content");
    const id = randomUUID();
    const title = cleanName(name);
    const metadata = JSON.stringify(structure ?? inferStructure(title, text, unit));
    this.use((db) =>
      transaction(db, () => {
        db.prepare("INSERT INTO library(id,name,body,size,created,unit) VALUES (?,?,?,?,?,?)").run(
          id,
          title,
          text,
          size,
          Date.now(),
          unit,
        );
        db.prepare("INSERT INTO document_structure(document,lines,structure) VALUES (?,?,?)").run(
          id,
          countLines(text),
          metadata,
        );
      }),
    );
    const provider = knowledgeModel(this.agentDir);
    if (provider) this.use((db) => indexStatus(db, this.file, id, provider));
    return id;
  }

  async importFile(name: string, bytes: AsyncIterable<Uint8Array>, signal: AbortSignal) {
    const title = cleanName(name);
    const { text, unit, structure } = await extractUpload(this.file, title, bytes, signal);
    signal.throwIfAborted();
    return this.insert(title, text, unit, structure);
  }

  async importWord(name: string, bytes: Uint8Array, signal: AbortSignal) {
    const { text } = await extractUpload(this.file, "source.docx", [bytes], signal);
    signal.throwIfAborted();
    return this.insert(name, text, "paragraph");
  }

  open(id: string) {
    const row = this.use((db) => db.prepare("SELECT name,body FROM library WHERE id=?").get(id));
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

  remove(ids: string[]) {
    if (arguments.length !== 1 || !ids.length || ids.length > knowledgeLimits.documents)
      throw new Error("Invalid selection");
    this.use((db) =>
      db
        .prepare("DELETE FROM library WHERE id IN (" + ids.map(() => "?").join(",") + ")")
        .run(...ids),
    );
    for (const id of ids) pauseEmbedding(this.file, id);
  }
}

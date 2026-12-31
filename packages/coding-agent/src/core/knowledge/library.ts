import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { DiagnosticTrace } from "../diagnostics/trace";
import { getAgentDir } from "../../config";
import type { PdfProgress } from "./pdf-ocr";
import { extractUpload } from "./import-file";
import { knowledgeModel } from "../model-runtime";
import { countLines, inferStructure, type Structure } from "./structure";
import { originalPdf, libraryFile, transaction, withLibrary } from "./store";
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

  retryIndex(id: string, trace?: DiagnosticTrace) {
    trace?.associate(id);
    trace?.enter("index");
    try {
      const provider = knowledgeModel(this.agentDir);
      trace?.modelReady(Boolean(provider));
      if (!provider) throw new Error("knowledge_models_required");
      return this.use((db) => {
        if (trace) {
          const document = db.prepare("SELECT name,size FROM library WHERE id=?").get(id);
          if (document) {
            trace.fileType(String(document.name));
            trace.size(Number(document.size));
          }
        }
        return indexStatus(db, this.file, id, provider, { retry: true, trace });
      });
    } catch (error) {
      trace?.fail(error);
      throw error;
    }
  }

  add(name: string, text: string) {
    return this.insert(name, text, "line");
  }

  private insert(
    name: string,
    text: string,
    unit: string,
    structure?: Structure,
    id = randomUUID(),
    trace?: DiagnosticTrace,
  ) {
    const size = Buffer.byteLength(text);
    if (
      !text.trim() ||
      size > knowledgeLimits.documentBytes ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/u.test(text)
    )
      throw new Error("Invalid document content");
    const title = cleanName(name);
    trace?.skip("ocr");
    trace?.enter("storage");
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
    trace?.modelReady(Boolean(provider));
    if (provider) this.use((db) => indexStatus(db, this.file, id, provider, { trace }));
    else {
      trace?.associate(id);
      trace?.finish();
    }
    return id;
  }

  async importFile(
    name: string,
    bytes: AsyncIterable<Uint8Array>,
    signal: AbortSignal,
    onProgress?: PdfProgress,
    trace?: DiagnosticTrace,
  ) {
    const id = randomUUID();
    const original = originalPdf(this.agentDir, id);
    let retained = false;
    try {
      trace?.fileType(name);
      const title = cleanName(name);
      trace?.enter("upload");
      const { text, unit, structure } = await extractUpload(
        this.file,
        title,
        bytes,
        signal,
        { agentDir: this.agentDir, onProgress, trace },
        (path) => {
          trace?.enter("storage");
          mkdirSync(dirname(original), { recursive: true, mode: 0o700 });
          renameSync(path, original);
          retained = true;
        },
      );
      signal.throwIfAborted();
      return this.insert(title, text, unit, structure, id, trace);
    } catch (error) {
      trace?.fail(error);
      if (retained) {
        rmSync(original, { force: true });
        this.remove([id]);
      }
      throw error;
    }
  }

  async importWord(name: string, bytes: Uint8Array, signal: AbortSignal, trace?: DiagnosticTrace) {
    try {
      trace?.enter("upload");
      const { text } = await extractUpload(this.file, "source.docx", [bytes], signal, {
        agentDir: this.agentDir,
        trace,
      });
      signal.throwIfAborted();
      return this.insert(name, text, "paragraph", undefined, undefined, trace);
    } catch (error) {
      trace?.fail(error);
      throw error;
    }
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

  sources(session: string, { includePages = false } = {}) {
    if (!session || !existsSync(this.file)) return [];
    return this.use((db) => {
      const rows = db
        .prepare(
          "SELECT l.id,l.name" +
            (includePages ? ",d.structure,d.lines" : "") +
            " FROM library_sources s JOIN library l ON l.id=s.document " +
            (includePages ? "LEFT JOIN document_structure d ON d.document=l.id " : "") +
            "WHERE s.session=? ORDER BY l.name,l.id",
        )
        .all(session);
      if (!rows.length) return [];
      const provider = knowledgeModel(this.agentDir);
      return rows.map((row) => {
        const structure: Structure | undefined = row.structure
          ? JSON.parse(String(row.structure))
          : undefined;
        const pages =
          structure?.kind === "page"
            ? {
                pageStarts: structure.sections.map((section) => section.line!),
                lines: Number(row.lines),
              }
            : undefined;
        return {
          ...pages,
          ...(existsSync(originalPdf(this.agentDir, String(row.id))) ? { originalPdf: true } : {}),
          id: String(row.id),
          name: String(row.name),
          ...indexStatus(db, this.file, String(row.id), provider),
        };
      });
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
    this.use((db) => {
      const remove = db.prepare("DELETE FROM library WHERE id=? RETURNING id");
      transaction(db, () => {
        for (const id of new Set(ids)) {
          if (remove.get(id)) rmSync(originalPdf(this.agentDir, id), { force: true });
        }
      });
    });
    for (const id of ids) pauseEmbedding(this.file, id);
  }
}

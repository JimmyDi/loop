import { withLibrary } from "./store";
import { countLines, inferStructure, type Structure } from "./structure";
import { knowledgeLimits } from "./limits";

const linked =
  " FROM library_sources s JOIN library l ON l.id=s.document LEFT JOIN document_structure d ON d.document=l.id WHERE s.session=?";
const checkOffset = (offset: number) => {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid offset");
};

export const listDocuments = (file: string, session: string, offset: number, model?: string) =>
  withLibrary(file, (db) => {
    checkOffset(offset);
    const limit = knowledgeLimits.toolItems;
    const rows = db
      .prepare(
        "SELECT l.id,l.name,l.size,l.created,l.unit,d.lines, EXISTS(SELECT 1 FROM indexes i WHERE i.document=l.id AND i.model=? AND i.done=i.total AND i.failed=0) AS ready" +
          linked +
          " ORDER BY l.name,l.id LIMIT ? OFFSET ?",
      )
      .all(model ?? null, session, limit + 1, offset);
    const documents = rows.slice(0, limit).map((row) => ({
      documentId: String(row.id),
      name: String(row.name),
      size: Number(row.size),
      created: Number(row.created),
      unit: String(row.unit),
      lines: row.lines === null ? undefined : Number(row.lines),
      ready: !!row.ready,
    }));
    return { documents, nextOffset: rows.length > limit ? offset + limit : undefined };
  });

const load = (file: string, session: string, documentId: string, includeBody: boolean) =>
  withLibrary(file, (db) => {
    const bodyField = includeBody ? "l.body" : "CASE WHEN d.document IS NULL THEN l.body END";
    const row = db
      .prepare(
        "SELECT l.name,l.unit,d.lines,d.structure," +
          bodyField +
          " AS body" +
          linked +
          " AND l.id=?",
      )
      .get(session, documentId);
    if (!row) throw new Error("Knowledge document unavailable. Use knowledge_list.");
    const path = String(row.name),
      unit = String(row.unit),
      body = String(row.body ?? "");
    const structure: Structure = row.structure
      ? JSON.parse(String(row.structure))
      : inferStructure(path, body, unit);
    const lines = row.lines === null ? countLines(body) : Number(row.lines);
    const pages = structure.sections.at(-1)?.page;
    return { documentId, path, unit, body, structure, lines, pages };
  });

export const pageLocation = (file: string, session: string, documentId: string, page: number) => {
  const { structure, lines, unit, path } = load(file, session, documentId, false);
  const section = structure.sections[page - 1];
  if (!structure.originalPdf || structure.kind !== "page")
    throw new Error("Original PDF unavailable. Reimport the PDF to read page images.");
  if (!Number.isSafeInteger(page) || !section?.line || section.page !== page)
    throw new Error("Invalid PDF page");
  return {
    documentId,
    path,
    page,
    unit,
    line: section.line,
    last: (structure.sections[page]?.line ?? lines + 1) - 1,
  };
};

export const documentOutline = (
  file: string,
  session: string,
  documentId: string,
  offset: number,
) => {
  checkOffset(offset);
  const { path, unit, lines, pages, structure } = load(file, session, documentId, false);
  const bookmarks = structure.bookmarks?.length ? structure.bookmarks : undefined;
  const all = bookmarks ?? structure.sections;
  const end = offset + knowledgeLimits.toolItems;
  const entries = all.slice(offset, end).map((entry, index) => {
    let nextIndex = offset + index + 1;
    while (!bookmarks && all[nextIndex] && all[nextIndex]!.level > entry.level) nextIndex++;
    const next = all[nextIndex];
    const last = bookmarks ? entry.line : (next?.line ?? lines + 1) - 1;
    return { ...entry, title: entry.title.slice(0, knowledgeLimits.nameCharacters), last };
  });
  return {
    documentId,
    path,
    unit,
    lines,
    pages,
    kind: bookmarks ? "bookmark" : structure.kind,
    entries,
    total: all.length,
    nextOffset: end < all.length ? end : undefined,
  };
};

export type DocumentRange = {
  documentId: string;
  startLine?: number;
  endLine?: number;
  startPage?: number;
  endPage?: number;
  offset?: number;
};

const lineStart = (body: string, line: number) => {
  let start = 0;
  for (let i = 1; i < line; i++) {
    const newline = body.indexOf("\n", start);
    if (newline < 0) return body.length;
    start = newline + 1;
  }
  return start;
};

export const readRange = (file: string, session: string, range: DocumentRange) => {
  const { documentId, startLine, endLine, startPage, endPage, offset = 0 } = range;
  checkOffset(offset);
  const byPage = startPage !== undefined;
  if (
    byPage
      ? startLine !== undefined || endLine !== undefined
      : startLine === undefined || endPage !== undefined
  )
    throw new Error("Specify one line or page range");
  const first = startPage ?? startLine!;
  const end = endPage ?? endLine ?? first;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(end) || first < 1 || end < first)
    throw new Error("Invalid document range");
  const { path, unit, body, structure, lines, pages } = load(file, session, documentId, true);
  let line = first,
    last = end;
  if (byPage) {
    if (!pages || end > pages) throw new Error("Page unavailable. Check knowledge_outline.");
    const start = structure.sections.find((section) => section.page === first);
    if (!start?.line) throw new Error("Page has no extracted text");
    line = start.line;
    last = (structure.sections.find((section) => section.page! > end)?.line ?? lines + 1) - 1;
  }
  if (last > lines) throw new Error("Line outside document");
  const from = lineStart(body, line);
  const to = last === lines ? body.length : lineStart(body, last + 1) - 1;
  const begin = from + offset;
  if (begin > to || (begin === to && offset > 0) || /[\udc00-\udfff]/.test(body.charAt(begin)))
    throw new Error("Invalid range offset");
  let stop = Math.min(to, begin + knowledgeLimits.readCharacters);
  if (/[\udc00-\udfff]/.test(body.charAt(stop))) stop--;
  const text = body.slice(begin, stop);
  line += countLines(body.slice(from, begin)) - 1;
  return {
    documentId,
    path,
    unit,
    line,
    last: line + countLines(text) - 1,
    body: text,
    nextOffset: stop < to ? stop - from : undefined,
  };
};

import type { SQLOutputValue } from "node:sqlite";
import { overlapStart } from "./documents";
import type { Section } from "./structure";
import { knowledgeLimits } from "./limits";
import { withLibrary } from "./store";
import type { KnowledgeModel } from "./inference";

const authorized =
  " FROM library_sources s JOIN library l ON l.id=s.document JOIN passages p ON p.document=l.id JOIN indexes i ON i.document=l.id WHERE s.session=? AND i.model=? AND i.done=i.total AND i.failed=0 ";
const fields = "p.id,l.name AS path,l.id AS documentId,l.unit,p.line,p.last";

const location = (row: Record<string, SQLOutputValue>) => ({
  id: String(row.id),
  path: String(row.path),
  documentId: String(row.documentId),
  unit: String(row.unit),
  line: Number(row.line),
  last: Number(row.last),
});

export const readPassage = (file: string, session: string, id: string, model: string) =>
  withLibrary(file, (db) => {
    const row = db
      .prepare("SELECT " + fields + ",p.body" + authorized + "AND p.id=?")
      .get(session, model, id);
    if (row) return { ...location(row), body: String(row.body) };
  });

export type RetrievalMetrics = {
  embeddingMs: number;
  vectorSearchMs: number;
  rerankMs: number;
  candidates: number;
};

type Hit = ReturnType<typeof location> & { preview: string };
type RankedHit = Hit & { position: number; rank: number };

// Indexing inserts a document's passages in source order. Never bridge an unselected row.
const mergeHits = (hits: RankedHit[]): Hit[] => {
  const groups: RankedHit[] = [];
  for (const hit of hits.sort((a, b) => a.position - b.position)) {
    const previous = groups.at(-1);
    if (
      previous &&
      previous.documentId === hit.documentId &&
      previous.unit === hit.unit &&
      previous.position + 1 === hit.position &&
      hit.line <= previous.last
    ) {
      const overlap = previous.preview.slice(
        overlapStart(previous.preview, previous.preview.length),
      );
      if (overlap && hit.preview.startsWith(overlap)) {
        previous.preview += hit.preview.slice(overlap.length);
        previous.last = Math.max(previous.last, hit.last);
        previous.position = hit.position;
        if (hit.rank < previous.rank) {
          previous.rank = hit.rank;
          previous.id = hit.id;
        }
        continue;
      }
    }
    groups.push(hit);
  }
  return groups.sort((a, b) => a.rank - b.rank).map(({ position, rank, ...hit }) => hit);
};

export const retrieve = async (
  file: string,
  session: string,
  query: string,
  model: KnowledgeModel,
  signal: AbortSignal,
  documentId?: string,
  measure?: (metrics: RetrievalMetrics) => void,
) => {
  const start = performance.now();
  const vector = await model.query(query, signal);
  signal.throwIfAborted();
  if (!vector.every(Number.isFinite) || !vector.some((value) => value !== 0))
    throw new Error("Invalid query embedding");
  const embedded = performance.now();
  const rows = withLibrary(
    file,
    (db) =>
      db
        .prepare(
          "SELECT p.id,p.body,vec_distance_cosine(p.vector,?) AS distance" +
            authorized +
            (documentId === undefined ? "" : "AND s.document=? ") +
            "AND typeof(p.vector)='blob' AND length(p.vector)=? ORDER BY distance ASC NULLS LAST,p.id LIMIT ?",
        )
        .all(
          vector,
          session,
          model.id,
          ...(documentId === undefined ? [] : [documentId]),
          vector.byteLength,
          knowledgeLimits.candidates,
        )
        .filter((row) => Number.isFinite(row.distance)),
    { vectorSearch: true },
  );
  const selected = performance.now();
  const report = (rerankMs: number) =>
    measure?.({
      embeddingMs: embedded - start,
      vectorSearchMs: selected - embedded,
      rerankMs,
      candidates: rows.length,
    });
  if (!rows.length) {
    report(0);
    return [];
  }
  const scores = await model.rank(
    query,
    rows.map((row) => String(row.body)),
    signal,
  );
  signal.throwIfAborted();
  if (scores.length !== rows.length || !scores.every(Number.isFinite))
    throw new Error("Invalid reranking scores");
  report(performance.now() - selected);
  const ordered = rows
    .map((row, i) => ({ id: String(row.id), score: scores[i]! }))
    .sort((a, b) => b.score - a.score);
  // Re-check task grants and generation after inference, including renames and revocations.
  return withLibrary(file, (db) => {
    const preview = db.prepare(
      "SELECT " + fields + ",p.rowid AS position,p.body AS preview" + authorized + "AND p.id=?",
    );
    const hits: RankedHit[] = [];
    for (const { id } of ordered) {
      const row = preview.get(session, model.id, id);
      if (row)
        hits.push({
          ...location(row),
          preview: String(row.preview),
          position: Number(row.position),
          rank: hits.length,
        });
      if (hits.length === knowledgeLimits.results) break;
    }
    const pages = new Map<string, Section[]>();
    const lookup = db.prepare(
      "SELECT json_extract(structure,'$.sections') AS pages FROM document_structure WHERE document=? AND json_extract(structure,'$.originalPdf')=1",
    );
    return mergeHits(hits).map((hit) => {
      let sections = pages.get(hit.documentId);
      if (!sections) {
        const row = lookup.get(hit.documentId);
        sections = row ? (JSON.parse(String(row.pages)) as Section[]) : [];
        pages.set(hit.documentId, sections);
      }
      const index = sections.findLastIndex(
        (item) => item.line !== undefined && item.line <= hit.line,
      );
      const page = sections[index]?.page;
      return page && (sections[index + 1]?.line ?? Infinity) > hit.last ? { ...hit, page } : hit;
    });
  });
};

import type { SQLOutputValue } from "node:sqlite";
import { knowledgeLimits } from "./limits";
import { createCosineScorer } from "./similarity";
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

export const retrieve = async (
  file: string,
  session: string,
  query: string,
  model: KnowledgeModel,
  signal: AbortSignal,
  documentId?: string,
) => {
  const vector = await model.query(query, signal);
  signal.throwIfAborted();
  const rows = withLibrary(file, (db) => {
    db.function(
      "cosine_similarity",
      { deterministic: true, directOnly: true },
      createCosineScorer(vector),
    );
    // SQLite sorts NULL scores last, so invalid vectors cannot displace valid candidates.
    return db
      .prepare(
        "SELECT p.id,p.body,cosine_similarity(p.vector) AS similarity" +
          authorized +
          (documentId === undefined ? "" : "AND s.document=? ") +
          "AND length(p.vector)=? ORDER BY similarity DESC,p.id LIMIT ?",
      )
      .all(
        session,
        model.id,
        ...(documentId === undefined ? [] : [documentId]),
        vector.byteLength,
        knowledgeLimits.candidates,
      )
      .filter((row) => row.similarity !== null);
  });
  if (!rows.length) return [];
  const scores = await model.rank(
    query,
    rows.map((row) => String(row.body)),
    signal,
  );
  signal.throwIfAborted();
  if (scores.length !== rows.length || !scores.every(Number.isFinite))
    throw new Error("Invalid reranking scores");
  const ordered = rows
    .map((row, i) => ({ id: String(row.id), score: scores[i]! }))
    .sort((a, b) => b.score - a.score);
  // Re-check task grants and generation after inference, including renames and revocations.
  return withLibrary(file, (db) => {
    const preview = db.prepare(
      "SELECT " + fields + ",substr(p.body,1,?) AS preview" + authorized + "AND p.id=?",
    );
    const hits = [];
    for (const { id } of ordered) {
      const row = preview.get(knowledgeLimits.previewCharacters, session, model.id, id);
      if (row) hits.push({ ...location(row), preview: String(row.preview) });
      if (hits.length === knowledgeLimits.results) break;
    }
    return hits;
  });
};

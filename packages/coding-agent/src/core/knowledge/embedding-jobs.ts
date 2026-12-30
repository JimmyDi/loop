import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import type { DiagnosticTrace } from "../diagnostics/trace";
import type { KnowledgeModel } from "./inference";
import { knowledgeLimits } from "./limits";
import { splitDocument } from "./documents";
import { transaction, withLibrary } from "./store";

type IndexStage = "index" | "embedding";

type Progress = { stage: IndexStage; traces: Set<DiagnosticTrace> };

const enter = (progress: Progress, stage: IndexStage) => {
  progress.stage = stage;
  for (const trace of progress.traces) trace.enter(stage);
};

const running = new Map<
  string,
  { progress: Progress; generation: string; stop: AbortController; work: Promise<void> }
>();
const key = (file: string, id: string) => file + "\0" + id;

const pauseTask = (task: string) => {
  running.get(task)?.stop.abort();
  running.delete(task);
};

export const pauseEmbedding = (file: string, id: string) => pauseTask(key(file, id));

export const pauseLibraryEmbeddings = (file: string) => {
  const prefix = key(file, "");
  for (const task of running.keys()) {
    if (task.startsWith(prefix)) pauseTask(task);
  }
};

export const prepareIndex = (
  db: DatabaseSync,
  id: string,
  model: string,
  retry: boolean,
  trace?: DiagnosticTrace,
) => {
  const current = db.prepare("SELECT * FROM indexes WHERE document=?").get(id);
  if (current?.model === model) {
    if (retry && current.failed)
      db.prepare("UPDATE indexes SET failed=0,generation=? WHERE document=?").run(randomUUID(), id);
    return;
  }
  const row = db
    .prepare(
      "SELECT l.body,d.structure FROM library l LEFT JOIN document_structure d ON d.document=l.id WHERE l.id=?",
    )
    .get(id);
  if (!row) throw new Error("Unknown library document");
  trace?.enter("chunk");
  const chunks = splitDocument(
    String(row.body),
    row.structure ? JSON.parse(String(row.structure)) : undefined,
  );
  if (!chunks.length) throw new Error("Invalid passage count");
  trace?.enter("index");
  db.prepare("DELETE FROM passages WHERE document=?").run(id);
  const insert = db.prepare("INSERT INTO passages(id,document,line,last,body) VALUES(?,?,?,?,?)");
  for (const { line, last, body } of chunks) insert.run(randomUUID(), id, line, last, body);
  db.prepare("INSERT OR REPLACE INTO indexes VALUES(?,?,?,0,?,0)").run(
    id,
    model,
    randomUUID(),
    chunks.length,
  );
};

const run = async (
  file: string,
  id: string,
  generation: string,
  provider: KnowledgeModel,
  signal: AbortSignal,
  progress: Progress,
) => {
  await setImmediate();
  while (existsSync(file)) {
    signal.throwIfAborted();
    const rows = withLibrary(file, (db) =>
      db
        .prepare(
          "SELECT p.id,p.body FROM passages p JOIN indexes i ON i.document=p.document WHERE p.document=? AND i.generation=? AND p.vector IS NULL ORDER BY p.rowid LIMIT ?",
        )
        .all(id, generation, knowledgeLimits.batchSize),
    );
    if (!rows.length) return;
    enter(progress, "embedding");
    const vectors = await provider.embed(
      rows.map((row) => String(row.body)),
      signal,
    );
    signal.throwIfAborted();
    if (
      vectors.length !== rows.length ||
      vectors.some((v) => !v.length || !v.every(Number.isFinite))
    )
      throw new Error("Invalid embeddings");
    enter(progress, "index");
    if (!existsSync(file)) return;
    withLibrary(file, (db) =>
      transaction(db, () => {
        if (
          !db.prepare("SELECT 1 FROM indexes WHERE document=? AND generation=?").get(id, generation)
        )
          return;
        const save = db.prepare("UPDATE passages SET vector=? WHERE id=? AND vector IS NULL");
        let done = 0;
        rows.forEach((row, i) => {
          done += Number(save.run(vectors[i]!, row.id!).changes);
        });
        db.prepare("UPDATE indexes SET done=done+?,failed=0 WHERE document=?").run(done, id);
      }),
    );
  }
};

export const resumeIndex = (
  file: string,
  id: string,
  generation: string,
  provider: KnowledgeModel,
  trace?: DiagnosticTrace,
) => {
  const task = key(file, id);
  const current = running.get(task);
  if (current?.generation === generation) {
    if (trace) {
      current.progress.traces.add(trace);
      trace.enter(current.progress.stage);
    }
    return current.work;
  }
  pauseEmbedding(file, id);
  const stop = new AbortController();
  const progress: Progress = { stage: "index", traces: new Set(trace ? [trace] : []) };
  const work = run(file, id, generation, provider, stop.signal, progress)
    .then(() => {
      for (const attempt of progress.traces) attempt.finish();
    })
    .catch((error) => {
      for (const attempt of progress.traces) attempt.fail(error);
      if (!stop.signal.aborted && existsSync(file))
        withLibrary(file, (db) =>
          db
            .prepare("UPDATE indexes SET failed=1 WHERE document=? AND generation=? AND done<total")
            .run(id, generation),
        );
      throw error;
    })
    .finally(() => {
      if (running.get(task)?.stop === stop) running.delete(task);
    });
  running.set(task, { generation, stop, work, progress });
  // A failed background job keeps its committed batches for an explicit retry.
  void work.catch(() => {});
  return work;
};

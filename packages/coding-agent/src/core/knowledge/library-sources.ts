import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { DiagnosticTrace } from "../diagnostics/trace";
import { prepareIndex, resumeIndex } from "./embedding-jobs";
import type { KnowledgeModel } from "./inference";
import { transaction, withLibrary } from "./store";

type IndexStatus = { ready: boolean; embedding?: { done: number; total: number; failed: boolean } };

export const indexStatus = (
  db: DatabaseSync,
  file: string,
  id: string,
  model?: KnowledgeModel,
  {
    retry = false,
    stored,
    trace,
  }: { trace?: DiagnosticTrace; retry?: boolean; stored?: Record<string, SQLOutputValue> } = {},
): IndexStatus => {
  if (!model) return { ready: false };
  const lookup = () => db.prepare("SELECT * FROM indexes WHERE document=?").get(id);
  let row = stored ?? lookup();
  if (row?.model !== model.id || (retry && row.failed)) {
    transaction(db, () => prepareIndex(db, id, model.id, retry, trace));
    row = lookup()!;
  }
  trace?.enter("index");
  trace?.associate(id, String(row.generation));
  if (row.done === row.total) {
    trace?.finish();
    return { ready: true };
  }
  if (!row.failed) void resumeIndex(file, id, String(row.generation), model, trace);
  return {
    ready: false,
    embedding: { done: Number(row.done), total: Number(row.total), failed: Boolean(row.failed) },
  };
};

export const indexSelection = async (
  file: string,
  session: string,
  ids: string[],
  provider: KnowledgeModel | undefined,
  signal: AbortSignal,
  background: boolean,
) => {
  signal.throwIfAborted();
  if (!provider) throw new Error("knowledge_models_required");
  const selected = [...new Set(ids)];
  const pending = withLibrary(file, (db) =>
    transaction(db, () =>
      selected.map((id) => {
        prepareIndex(db, id, provider.id, true);
        return db.prepare("SELECT generation,done,total FROM indexes WHERE document=?").get(id)!;
      }),
    ),
  );
  const work = pending.map((row, i) =>
    row.done === row.total
      ? undefined
      : resumeIndex(file, selected[i]!, String(row.generation), provider),
  );
  if (!background) {
    const cancelled = Promise.withResolvers<never>();
    const stop = () => cancelled.reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    try {
      await Promise.race([Promise.all(work), cancelled.promise]);
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }
  signal.throwIfAborted();
  withLibrary(file, (db) =>
    transaction(db, () => {
      const link = db.prepare("INSERT OR IGNORE INTO library_sources VALUES(?,?)");
      selected.forEach((id, i) => {
        const row = db
          .prepare("SELECT generation,done,total FROM indexes WHERE document=?")
          .get(id);
        if (
          !row ||
          row.generation !== pending[i]!.generation ||
          (!background && row.done !== row.total)
        )
          throw new Error("Library changed during indexing");
        link.run(session, id);
      });
    }),
  );
};

import type { DatabaseSync } from "node:sqlite";
import { documentSource, scan, splitDocument, tokens } from "./documents";
import type { EmbeddingProvider } from "./embedding";

export const indexSource = async (
  db: DatabaseSync,
  root: string,
  source: string,
  id: string,
  provider: EmbeddingProvider | undefined,
  signal: AbortSignal,
  excluded?: string,
) => {
  const base = db.prepare("SELECT model,revision FROM bases WHERE id=?").get(id);
  const model = provider?.id ?? "";
  const old = new Map(
    db
      .prepare("SELECT path,hash FROM docs WHERE base=?")
      .all(id)
      .map((row) => [String(row.path), row.hash]),
  );
  const changes = [];
  let dimension =
    base?.model === model
      ? Number(
          db
            .prepare(
              "SELECT length(vector) / 4 AS size FROM chunks JOIN docs ON docs.id=chunks.doc WHERE base=? LIMIT 1",
            )
            .get(id)?.size ?? 0,
        )
      : 0;
  let total = 0;
  for (const path of await scan(root, source, signal, excluded)) {
    signal.throwIfAborted();
    const doc = await documentSource(root, path, signal);
    if (base?.model === model && old.get(doc.path) === doc.hash) {
      old.delete(doc.path);
      continue;
    }
    const chunks = splitDocument(await doc.parse());
    total += chunks.length;
    if (total > 5000) throw new Error("Too many chunks");
    const vectors: Float32Array[] = [];
    if (provider)
      for (let i = 0; i < chunks.length; i += 16) {
        vectors.push(
          ...(await provider.embed(
            chunks.slice(i, i + 16).map((c) => c.body),
            signal,
          )),
        );
      }
    for (const vector of vectors) {
      dimension ||= vector.length;
      if (vector.length !== dimension)
        throw new Error("Embedding dimension changed. Recreate the collection.");
    }
    changes.push({ path: doc.path, hash: doc.hash, unit: doc.unit, chunks, vectors });
  }
  if (!base && !total) throw new Error("No supported content");
  signal.throwIfAborted();
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!base) db.prepare("INSERT INTO bases VALUES(?,?,1,?,1)").run(id, source, model);
    else if (
      !db
        .prepare("UPDATE bases SET revision=revision+1,model=? WHERE id=? AND revision=?")
        .run(model, id, Number(base.revision)).changes
    )
      throw new Error("Knowledge changed during refresh");
    const remove = db.prepare("DELETE FROM docs WHERE base=? AND path=?");
    for (const path of old.keys()) remove.run(id, path);
    const insert = db.prepare("INSERT INTO chunks(doc,line,last,body,vector) VALUES(?,?,?,?,?)");
    const index = db.prepare("INSERT INTO terms(rowid,words) VALUES(?,?)");
    for (const doc of changes) {
      const row = db
        .prepare("INSERT INTO docs(base,path,hash,unit) VALUES(?,?,?,?)")
        .run(id, doc.path, doc.hash, doc.unit);
      doc.chunks.forEach(({ line, last, body }, i) => {
        const chunk = insert.run(row.lastInsertRowid, line, last, body, doc.vectors[i] ?? null);
        index.run(chunk.lastInsertRowid, tokens(doc.path + " " + body).join(" "));
      });
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
};

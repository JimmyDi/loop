import { existsSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { getAgentDir, getSessionDir } from "../../config";
import { isWithin } from "../permissions/paths";
import { knowledgeEmbedding } from "../model-runtime";
import { indexSource } from "./indexer";
import { enabledChunks, openStore, retrieve } from "./store";

export class KnowledgeManager {
  private readonly file: string;
  private readonly root: string;
  private readonly excluded?: string;
  constructor(cwd: string, agentDir = getAgentDir()) {
    this.root = realpathSync(cwd);
    const storage = existsSync(agentDir) ? realpathSync(agentDir) : resolve(agentDir);
    if (isWithin(storage, this.root)) this.excluded = storage;
    this.file = join(
      agentDir,
      "knowledge",
      basename(getSessionDir(this.root, agentDir)),
      "knowledge.db",
    );
  }

  get embeddingConfigured() {
    return !!knowledgeEmbedding();
  }

  list() {
    if (!existsSync(this.file)) return [];
    const db = openStore(this.file);
    try {
      return db
        .prepare(
          "SELECT b.id,b.source,b.enabled,b.model,count(d.id) AS files FROM bases b LEFT JOIN docs d ON b.id=d.base GROUP BY b.id ORDER BY b.source",
        )
        .all()
        .map((row) => ({
          id: String(row.id),
          source: String(row.source),
          enabled: Boolean(row.enabled),
          files: Number(row.files),
          hybrid: !!row.model && row.model === knowledgeEmbedding()?.id,
        }));
    } finally {
      db.close();
    }
  }

  async add(source: string, signal = new AbortController().signal) {
    if (!source.trim() || isAbsolute(source) || source.includes("\0"))
      throw new Error("Expected project-relative source");
    const path = relative(this.root, resolve(this.root, source)).split(sep).join("/") || ".";
    const id = randomUUID();
    const provider = knowledgeEmbedding();
    const db = openStore(this.file, !!provider);
    try {
      if (db.prepare("SELECT id FROM bases WHERE source=?").get(path))
        throw new Error("Already indexed");
      await indexSource(db, this.root, path, id, provider, signal, this.excluded);
      return id;
    } finally {
      db.close();
    }
  }

  async refresh(id: string, signal = new AbortController().signal) {
    const base = this.list().find((item) => item.id === id);
    if (!base) throw new Error("Unknown knowledge base");
    const provider = knowledgeEmbedding();
    const db = openStore(this.file, !!provider);
    try {
      await indexSource(db, this.root, base.source, id, provider, signal, this.excluded);
    } finally {
      db.close();
    }
  }

  setEnabled(id: string, enabled: boolean) {
    const db = openStore(this.file);
    try {
      db.prepare("UPDATE bases SET enabled=? WHERE id=?").run(Number(enabled), id);
    } finally {
      db.close();
    }
  }

  remove(id: string) {
    const db = openStore(this.file);
    try {
      db.prepare("DELETE FROM bases WHERE id=?").run(id);
    } finally {
      db.close();
    }
  }

  async search(query: string, signal = new AbortController().signal) {
    signal.throwIfAborted();
    const bases = this.list().filter((item) => item.enabled);
    if (!bases.length) return [];
    const provider = bases.some((item) => item.hybrid) ? knowledgeEmbedding() : undefined;
    const vector = provider ? (await provider.embed([query], signal))[0] : undefined;
    signal.throwIfAborted();
    const db = openStore(this.file, !!vector);
    try {
      return retrieve(db, query, provider?.id ?? "", vector);
    } finally {
      db.close();
    }
  }

  read(id: number) {
    if (!existsSync(this.file)) return;
    const db = openStore(this.file);
    try {
      return db
        .prepare("SELECT c.id,d.path,d.unit,c.line,c.last,c.body" + enabledChunks + "WHERE c.id=?")
        .get(id);
    } finally {
      db.close();
    }
  }
}

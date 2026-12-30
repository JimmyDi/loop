import { createHash } from "node:crypto";
import { type Checkpoint, resumeCheckpoint } from "./checkpoint";
import { capacity, type DiagnosticRecord, lifetime, project } from "./record";

export type Snapshot = { day: string; row: DiagnosticRecord };
type Association = { document: string; generation?: string };
type Owner = { traceId: string; created: number; generation?: string };

const digest = (id: string) => createHash("sha256").update(id).digest("hex");
const validDigest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export class History {
  readonly entries = new Map<string, Snapshot>();
  private readonly owners = new Map<string, Owner>();

  restoreCheckpoint(day: string, data: Checkpoint & { links?: Association[] }) {
    const row = resumeCheckpoint(data);
    const previous = this.entries.get(row.traceId)?.row;
    // Failure writes can finish just before a crash leaves the old checkpoint behind.
    if (previous && previous.created >= row.created) return;
    this.restore(day, { ...row, links: data.links });
  }

  restore(day: string, data: DiagnosticRecord & { links?: Association[] }) {
    const row = project(data);
    if (row.created > Date.now()) throw new Error("future_diagnostic");
    if (row.result === "success" || row.result === "cancelled") this.entries.delete(row.traceId);
    else this.entries.set(row.traceId, { day, row });
    // Replay owners even for expired rows. Pruning afterwards prevents fallback to an old retry.
    if (Array.isArray(data.links)) {
      for (const link of data.links) {
        if (
          validDigest(link?.document) &&
          (link.generation === undefined || validDigest(link.generation))
        ) {
          this.owners.set(link.document, {
            traceId: row.traceId,
            created: row.created,
            generation: link.generation,
          });
        }
      }
    }
  }

  overlay(live: History) {
    for (const [id, entry] of live.entries) this.entries.set(id, entry);
    for (const [key, owner] of live.owners) this.owners.set(key, owner);
  }

  associate(document: string, row: DiagnosticRecord, generation?: string) {
    const key = digest(document);
    const previous = this.owners.get(key);
    this.owners.set(key, {
      traceId: row.traceId,
      created: row.created,
      generation: generation && digest(generation),
    });
    if (this.owners.size > capacity) this.owners.delete(this.owners.keys().next().value!);
    return (
      previous !== undefined &&
      previous.traceId !== row.traceId &&
      this.get(previous.traceId)?.result === "failed"
    );
  }

  current(document: string, expected: { generation?: string; traceId?: string }) {
    const owner = this.owners.get(digest(document));
    if (
      !owner ||
      (expected.traceId !== undefined && owner.traceId !== expected.traceId) ||
      (expected.generation !== undefined && digest(expected.generation) !== owner.generation)
    )
      return;
    const row = this.get(owner.traceId);
    return row?.created === owner.created ? project(row) : undefined;
  }

  get(id: string) {
    const row = this.entries.get(id)?.row;
    return row && row.created > Date.now() - lifetime ? row : undefined;
  }

  list(id?: string) {
    if (id !== undefined) {
      const row = this.get(id);
      return row ? [project(row)] : [];
    }
    const cutoff = Date.now() - lifetime;
    return [...this.entries.values()]
      .reverse()
      .filter(({ row }) => row.created > cutoff)
      .sort((a, b) => b.row.created - a.row.created)
      .map(({ row }) => project(row));
  }

  prune() {
    const initial = this.entries.size;
    const oldestFirst = [...this.entries.values()].sort((a, b) => a.row.created - b.row.created);
    for (const { row } of oldestFirst) {
      if (this.entries.size <= capacity && row.created > Date.now() - lifetime) break;
      this.entries.delete(row.traceId);
    }
    for (const [key, owner] of this.owners) {
      if (this.entries.get(owner.traceId)?.row.created !== owner.created) this.owners.delete(key);
    }
    return initial !== this.entries.size;
  }

  private links() {
    const byTrace = new Map<string, Association[]>();
    for (const [document, owner] of this.owners) {
      if (this.entries.get(owner.traceId)?.row.created !== owner.created) continue;
      const links = byTrace.get(owner.traceId) ?? [];
      links.push({ document, generation: owner.generation });
      byTrace.set(owner.traceId, links);
    }
    return byTrace;
  }

  failureCount() {
    return [...this.entries.values()].filter(({ row }) => row.result === "failed").length;
  }

  checkpoints() {
    const running = [...this.entries.values()].filter(({ row }) => row.result === "running");
    if (!running.length) return "";
    const links = this.links();
    return JSON.stringify(
      running.map(({ row: { traceId, created, module, stage } }) => ({
        traceId,
        created,
        module,
        stage,
        links: links.get(traceId),
      })),
    );
  }

  serialize(entries: Iterable<Snapshot>) {
    const byTrace = this.links();
    const days = new Map<string, string>();
    for (const { day, row } of entries) {
      if (row.result !== "failed") continue;
      const line = JSON.stringify({ ...row, links: byTrace.get(row.traceId) });
      days.set(day, (days.get(day) ?? "") + line + "\n");
    }
    return days;
  }
}

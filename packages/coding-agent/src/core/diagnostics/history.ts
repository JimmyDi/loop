import { createHash } from "node:crypto";
import { capacity, type DiagnosticRecord, lifetime, project } from "./record";

export type Snapshot = { day: string; row: DiagnosticRecord };
type Association = { document: string; generation?: string };
type Owner = { traceId: string; created: number; generation?: string };

const digest = (id: string) => createHash("sha256").update(id).digest("hex");
const validDigest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export class History {
  readonly entries = new Map<string, Snapshot>();
  private readonly owners = new Map<string, Owner>();

  restore(day: string, line: string) {
    const data = JSON.parse(line);
    const row = project(data);
    if (row.created > Date.now()) throw new Error("future_diagnostic");
    this.entries.set(row.traceId, { day, row });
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
    this.owners.set(digest(document), {
      traceId: row.traceId,
      created: row.created,
      generation: generation && digest(generation),
    });
    if (this.owners.size > capacity) this.owners.delete(this.owners.keys().next().value!);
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

  serialize(entries: Iterable<Snapshot>) {
    const byTrace = new Map<string, Association[]>();
    for (const [document, owner] of this.owners) {
      if (this.entries.get(owner.traceId)?.row.created !== owner.created) continue;
      const links = byTrace.get(owner.traceId) ?? [];
      links.push({ document, generation: owner.generation });
      byTrace.set(owner.traceId, links);
    }
    const days = new Map<string, string>();
    for (const { day, row } of entries) {
      const line = JSON.stringify({ ...row, links: byTrace.get(row.traceId) });
      days.set(day, (days.get(day) ?? "") + line + "\n");
    }
    return days;
  }
}

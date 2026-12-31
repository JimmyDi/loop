import type { Attempt } from "./attempt";
import { History, type Snapshot } from "./history";
import { PersistenceClient } from "./persistence-client";
import { type DiagnosticRecord, uuid } from "./record";
import { DiagnosticTrace } from "./trace";

export class DiagnosticStore {
  private readonly storage?: PersistenceClient;
  private history = new History();
  private epoch = 0;
  private clearedThrough = 0;
  private timer?: NodeJS.Timeout;
  private nextPrune = Date.now() + 3600000;
  private retry?: NodeJS.Timeout;
  private loaded = false;
  private readonly abandoned = new Set<string>();
  private readonly pending = new Map<string, Snapshot>();
  private lines = 0;
  private compact = false;
  private queue = Promise.resolve();
  private closing?: Promise<void>;

  constructor(root?: string) {
    if (!root) {
      this.loaded = true;
      return;
    }
    this.storage = new PersistenceClient(root);
    this.enqueue(() => this.load());
  }

  // Callers can await startup or a timer batch without forcing a disk write.
  ready() {
    return this.queue;
  }

  private enqueue(work: () => Promise<void>) {
    const epoch = this.epoch;
    const task = this.queue.then(() => (epoch === this.epoch ? work() : undefined));
    this.queue = task.catch(() => {});
    return task;
  }

  private async load() {
    if (this.loaded || !this.storage) return;
    const epoch = this.epoch;
    const saved = await this.storage
      .request({ type: "load", now: Date.now() })
      .catch(() => undefined);
    if (!saved || epoch !== this.epoch) return;
    const history = new History();
    history.overlay(saved.history);
    for (const [id, { row }] of history.entries) {
      if (row.result === "running" && !this.history.entries.has(id)) this.abandoned.add(id);
    }
    const overlap = saved.lines > 0 && this.history.entries.size > 0;
    history.overlay(this.history);
    this.history = history;
    if (history.prune() || saved.compact || overlap) this.compact = true;
    this.lines = saved.lines;
    this.loaded = true;
  }

  private save(row: DiagnosticRecord) {
    const now = Date.now();
    if (!this.timer && now >= this.nextPrune) {
      this.history.prune(now);
      this.nextPrune = now + 3600000;
    }
    const entry = { day: new Date(now).toISOString().slice(0, 10), row };
    const previous = this.history.entries.get(row.traceId)?.row;
    this.history.entries.set(row.traceId, entry);
    if (!this.storage) return;
    if (row.result === "failed") {
      this.pending.set(row.traceId, entry);
    } else if (previous?.result === "failed") {
      this.pending.delete(row.traceId);
      this.compact = true;
    }
    this.schedule();
  }

  private schedule() {
    if (this.retry || this.closing) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      this.enqueue(() => this.flush(false));
    }, 1000).unref();
  }

  private async flush(sweep: boolean) {
    if (!this.storage) return;
    const epoch = this.epoch;
    if (!this.loaded) await this.load();
    if (epoch !== this.epoch) return;
    if (!this.loaded) {
      if (this.pending.size || this.history.entries.size) this.schedule();
      return;
    }
    if (this.timer) this.recover();
    if (sweep || this.compact) this.history.prune();
    const replace =
      this.compact || (sweep && this.lines + this.pending.size > this.history.failureCount());
    const failures = this.history.failures(
      replace ? this.history.entries.values() : this.pending.values(),
    );
    const checkpoints = this.history.checkpoints();
    this.pending.clear();
    this.compact = false;
    try {
      await this.storage.request({ type: replace ? "replace" : "append", failures, checkpoints });
      if (epoch === this.epoch) this.lines = (replace ? 0 : this.lines) + failures.length;
    } catch {
      if (epoch !== this.epoch) return;
      this.compact = true;
      this.schedule();
    }
  }

  current(document: string, expected: { generation?: string; traceId?: string } = {}) {
    return this.history.current(document, expected);
  }

  list(id?: string) {
    return this.history.list(id);
  }

  start(input: Attempt) {
    const storage = this.storage;
    if (storage && this.loaded && !this.closing && storage.needsSample()) {
      this.enqueue(async () => {
        await storage.request({ type: "sample" });
      });
    }
    const epoch = this.epoch;
    return new DiagnosticTrace(
      uuid(input.traceId) && (!this.loaded || this.history.get(input.traceId))
        ? { ...input, traceId: undefined }
        : input,
      (row) => this.save(row),
      () => epoch >= this.clearedThrough,
      (document, row, generation) => {
        if (this.history.associate(document, row, generation)) this.compact = true;
        this.save(row);
      },
      () => storage?.disk,
    );
  }

  clear() {
    if (this.closing) return Promise.reject(new Error("diagnostics_closed"));
    const previous = this.history;
    const loaded = this.loaded;
    const clearedThrough = this.clearedThrough;
    this.clearedThrough = ++this.epoch;
    this.loaded = true;
    this.history = new History();
    this.abandoned.clear();
    this.pending.clear();
    this.lines = 0;
    this.compact = false;
    clearTimeout(this.retry);
    this.retry = undefined;
    const epoch = this.epoch;
    return this.enqueue(async () => {
      try {
        await this.storage?.request({ type: "clear" });
      } catch (error) {
        if (epoch === this.epoch) {
          this.clearedThrough = clearedThrough;
          previous.overlay(this.history);
          previous.prune();
          this.history = previous;
          this.loaded = loaded;
          this.compact = true;
          this.schedule();
        }
        throw error;
      }
    });
  }

  private recover() {
    for (const id of this.abandoned) {
      const row = this.history.get(id);
      if (!row || row.result !== "running") continue;
      row.result = "failed";
      row.code = "interrupted";
      row.stages[row.stage].status = "failed";
      this.save(row);
    }
    this.abandoned.clear();
  }

  maintain() {
    if (!this.storage || this.closing) return this.ready();
    clearInterval(this.timer);
    const sweep = () => this.enqueue(() => this.flush(true));
    this.timer = setInterval(sweep, 3600000).unref();
    return sweep();
  }

  close() {
    if (this.closing) return this.closing;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    this.closing = this.enqueue(async () => {
      try {
        await this.flush(true);
      } finally {
        await this.storage?.close();
      }
    });
    return this.closing;
  }
}

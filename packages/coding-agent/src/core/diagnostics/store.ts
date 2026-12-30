import type { Attempt } from "./attempt";
import { DailyFiles, dayOf } from "./daily-files";
import { History, type Snapshot } from "./history";
import { capacity, type DiagnosticRecord, uuid } from "./record";
import { DiagnosticTrace } from "./trace";

export class DiagnosticStore {
  private readonly files?: DailyFiles;
  private history = new History();
  private epoch = 0;
  private timer?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private loaded = false;
  private readonly abandoned = new Set<string>();
  private readonly pending = new Map<string, Snapshot>();
  private writing?: Map<string, string>;
  private due = false;
  private lines = 0;
  private compact = false;

  constructor(root?: string) {
    if (root) this.files = new DailyFiles(root);
    this.load();
  }

  private load() {
    if (this.loaded || !this.files) return;
    const saved = new History();
    let lines = 0;
    try {
      const repair = this.files.read((day, line) => {
        lines++;
        try {
          const data = JSON.parse(line);
          saved.restore(day, data);
          if (data.result !== "failed") this.compact = true;
        } catch {
          // A truncated line cannot hide other reports or consume the next append.
          this.compact = true;
        }
      });
      if (repair) this.compact = true;
      for (const checkpoint of this.files.readCheckpoints()) {
        try {
          saved.restoreCheckpoint(dayOf(Date.now()), checkpoint);
        } catch {
          // Skip only the malformed checkpoint.
        }
      }
    } catch {
      return;
    }
    for (const [id, { row }] of saved.entries) {
      if (row.result === "running" && !this.history.entries.has(id)) this.abandoned.add(id);
    }
    if (lines && this.history.entries.size) this.compact = true;
    saved.overlay(this.history);
    this.history = saved;
    if (saved.prune() || lines > saved.entries.size) this.compact = true;
    this.lines = lines;
    this.loaded = true;
    if (this.timer) this.recover();
  }

  private save(row: DiagnosticRecord) {
    const entry = { day: dayOf(Date.now()), row };
    const previous = this.history.entries.get(row.traceId)?.row;
    this.history.entries.set(row.traceId, entry);
    if (this.history.entries.size > capacity) this.history.prune();
    if (!this.files) return;
    if (row.result === "failed" && this.history.entries.has(row.traceId)) {
      this.pending.set(row.traceId, entry);
    } else if (previous?.result === "failed") {
      this.pending.delete(row.traceId);
      this.compact = true;
    }
    if (this.pending.size > capacity * 2) {
      this.pending.clear();
      this.compact = true;
    }
    this.schedule();
  }

  private schedule() {
    if (this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      if (this.writing) this.due = true;
      else this.flush(false);
    }, 1000).unref();
  }

  private flush(sync: boolean) {
    this.due = false;
    const files = this.files;
    if (!files) return;
    this.load();
    if (!this.loaded) {
      if (!sync) this.schedule();
      return;
    }
    try {
      // Detach outstanding file descriptors by replacing their paths on shutdown or cleanup.
      // A memory-only outcome can evict a stored failure without adding a replacement line.
      const limit = sync ? this.history.failureCount() : capacity * 2;
      if (this.writing || this.compact || this.lines + this.pending.size > limit) {
        this.rewrite();
        return;
      }
      const checkpoints = this.history.checkpoints();
      if (!this.pending.size) {
        files.saveCheckpoints(checkpoints);
        return;
      }
      const batch = this.history.serialize(this.pending.values());
      this.lines += this.pending.size;
      this.pending.clear();
      if (sync) {
        for (const [day, text] of batch) files.appendSync(day, text);
        files.saveCheckpoints(checkpoints);
        return;
      }
      this.writing = batch;
      let remaining = batch.size;
      for (const [day, text] of batch)
        files.append(day, text, (failed) => {
          if (this.writing !== batch) return;
          if (failed) this.compact = true;
          if (--remaining === 0) {
            this.writing = undefined;
            if (!this.compact) {
              try {
                files.saveCheckpoints(checkpoints);
              } catch {
                this.schedule();
              }
            }
            if (this.due) this.flush(false);
            else if (this.compact || this.pending.size) this.schedule();
          }
        });
    } catch {
      this.writing = undefined;
      this.compact = true;
      if (!sync) this.schedule();
    }
  }

  private rewrite() {
    this.history.prune();
    this.files?.replace(this.history.serialize(this.history.entries.values()));
    this.files?.saveCheckpoints(this.history.checkpoints());
    this.lines = this.history.failureCount();
    this.pending.clear();
    this.writing = undefined;
    this.compact = false;
  }

  current(document: string, expected: { generation?: string; traceId?: string } = {}) {
    return this.history.current(document, expected);
  }

  list(id?: string) {
    return this.history.list(id);
  }

  start(input: Attempt) {
    if (!this.loaded && this.timer) this.sweep();
    const epoch = this.epoch;
    return new DiagnosticTrace(
      uuid(input.traceId) && this.history.get(input.traceId)
        ? { ...input, traceId: undefined }
        : input,
      (row) => this.save(row),
      () => epoch === this.epoch,
      (document, row, generation) => {
        if (this.history.associate(document, row, generation)) this.compact = true;
        this.save(row);
      },
    );
  }

  clear() {
    this.files?.replace(new Map());
    this.files?.saveCheckpoints("", true);
    this.epoch++;
    this.loaded = true;
    this.history = new History();
    this.abandoned.clear();
    this.pending.clear();
    this.writing = undefined;
    this.lines = 0;
    this.compact = false;
    clearTimeout(this.retry);
    this.retry = undefined;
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

  private sweep() {
    this.load();
    if (!this.loaded) return;
    this.recover();
    this.history.prune();
    this.flush(true);
  }

  maintain() {
    if (!this.files) return;
    clearInterval(this.timer);
    this.sweep();
    this.timer = setInterval(() => this.sweep(), 3600000).unref();
  }

  close() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.flush(true);
    clearTimeout(this.retry);
    this.retry = undefined;
  }
}

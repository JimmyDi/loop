import { timelineSize, type Transfer, type TransferEvent } from "../../diagnostics/details";
import type { DiagnosticTrace } from "../../diagnostics/trace";
import { type DownloadEvent, transferEvents } from "../../resources/download-timing";

export class TransferMonitor {
  private readonly started = Date.now();
  private checkpoint?: number;
  private downloaded = 0;
  private readonly timeline: TransferEvent[] = [];
  constructor(
    private readonly trace: DiagnosticTrace,
    private readonly stats: Transfer,
  ) {}

  run<T>(work: () => Promise<T>) {
    return transferEvents.run((event) => this.event(event), work);
  }

  progress(received: number, total: number, final = false) {
    const now = Date.now();
    const delta = received - this.stats.received;
    if (delta > 0) {
      this.stats.lastProgress = now;
      // The first progress callback reports the existing partial file.
      if (this.checkpoint !== undefined) this.downloaded += delta;
    }
    this.stats.received = received;
    this.stats.total = total;
    if (final || this.checkpoint === undefined || now - this.checkpoint >= 5000) {
      this.checkpoint = now;
      this.event({ kind: "progress" }, !final);
    }
  }

  failed() {
    this.event({ kind: "failed" }, false);
  }

  private event(event: DownloadEvent | { kind: "progress" | "failed" }, persist = true) {
    const at = Date.now();
    const stats = this.stats;
    if (event.kind === "retry") stats.retries++;
    if ("status" in event && event.status) stats.httpStatus = event.status;
    if ("reason" in event && event.reason && (event.reason !== "download_failed" || !stats.reason))
      stats.reason = event.reason;
    // Repeated progress samples must not evict the last retry and connection details.
    if (event.kind === "progress" && this.timeline.at(-1)?.kind === "progress") this.timeline.pop();
    if (this.timeline.length >= timelineSize) this.timeline.shift();
    this.timeline.push({ ...event, at, received: stats.received });
    const duration = at - this.started;
    this.trace.transfer(
      {
        ...stats,
        timeline: this.timeline,
        bytesPerSecond: duration > 0 ? Math.round((1000 * this.downloaded) / duration) : undefined,
        stalledMs: Math.max(0, at - (stats.lastProgress ?? this.started)),
      },
      persist,
    );
  }
}

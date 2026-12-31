import { freemem } from "node:os";

import type { DownloadEvent } from "../resources/download-timing.ts";
import { reasons } from "./codes.ts";

export const pdfSteps = [
  "open",
  "metadata",
  "page",
  "text",
  "render",
  "recognize",
  "layout",
  "bookmarks",
] as const;
export type PdfStep = (typeof pdfSteps)[number];
export type DiskSample = { diskFreeMiB: number; diskSampledAt: number };
export type Resources = {
  rssMiB: number;
  heapUsedMiB: number;
  freeMemoryMiB: number;
} & Partial<DiskSample>;
const mib = (n: number) => Math.round(n / 1048576);
export const snapshot = (disk?: DiskSample): Resources => {
  const { rss, heapUsed } = process.memoryUsage();
  return { rssMiB: mib(rss), heapUsedMiB: mib(heapUsed), freeMemoryMiB: mib(freemem()), ...disk };
};
export const number = (n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000
    ? n
    : undefined;
export const projectResources = (r: Resources): Resources => ({
  rssMiB: number(r.rssMiB) ?? 0,
  heapUsedMiB: number(r.heapUsedMiB) ?? 0,
  freeMemoryMiB: number(r.freeMemoryMiB) ?? 0,
  diskFreeMiB: number(r.diskFreeMiB),
  diskSampledAt: number(r.diskSampledAt),
});
export const projectTimings = (times: Partial<Record<PdfStep, number>>) =>
  Object.fromEntries(
    pdfSteps.flatMap((key) => (number(times[key]) === undefined ? [] : [[key, times[key]]])),
  );

const kinds = ["request", "headers", "error", "retry", "progress", "failed"] as const;
export type TransferEvent = Omit<DownloadEvent, "kind"> & {
  kind: (typeof kinds)[number];
  at: number;
  received: number;
};
export type Transfer = {
  component: string;
  version?: string;
  received: number;
  total: number;
  retries: number;
  lastProgress?: number;
  httpStatus?: number;
  reason?: string;
  bytesPerSecond?: number;
  stalledMs?: number;
  timeline?: TransferEvent[];
};
export const timelineSize = 32;
const reason = (s?: string) => (s ? (reasons.includes(s) ? s : "unknown") : undefined);
const event = (e: TransferEvent): TransferEvent[] => {
  if (!kinds.includes(e?.kind) || number(e.at) === undefined || number(e.received) === undefined)
    return [];
  return [
    {
      kind: e.kind,
      phase:
        e.phase && ["dns", "connect", "tls", "response", "body"].includes(e.phase)
          ? e.phase
          : undefined,
      at: e.at,
      received: e.received,
      reason: reason(e.reason),
      status: number(e.status),
      delayMs: number(e.delayMs),
      dnsMs: number(e.dnsMs),
      connectMs: number(e.connectMs),
      tlsMs: number(e.tlsMs),
      responseMs: number(e.responseMs),
      elapsedMs: number(e.elapsedMs),
    },
  ];
};
const versions = ["2023-02-20-98590b7", "int8-c36d490", "1.1-155831f"];
export const projectTransfer = (t: Transfer): Transfer => ({
  component: ["engine", "asr", "vad", "tts", "manifest"].includes(t.component)
    ? t.component
    : "unknown",
  version: !t.version
    ? undefined
    : typeof t.version === "string" &&
        (versions.includes(t.version) || /^[0-9]{1,5}([.][0-9]{1,5}){0,3}$/.test(t.version))
      ? t.version
      : "unknown",
  received: number(t.received) ?? 0,
  total: number(t.total) ?? 0,
  retries: number(t.retries) ?? 0,
  lastProgress: number(t.lastProgress),
  httpStatus: number(t.httpStatus),
  reason: reason(t.reason),
  bytesPerSecond: number(t.bytesPerSecond),
  stalledMs: number(t.stalledMs),
  timeline: Array.isArray(t.timeline) ? t.timeline.slice(-timelineSize).flatMap(event) : undefined,
});

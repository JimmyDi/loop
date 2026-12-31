import type { DiagnosticRecord } from "@loop/coding-agent";
import { evidenceRows } from "./diagnostic-evidence";

export type AttemptKey = { traceId: string; generation?: string };

export type Diagnostic = Pick<
  DiagnosticRecord,
  "created" | "traceId" | "stage" | "module" | "result" | "code" | "client" | "type" | "bytes"
> &
  Partial<DiagnosticRecord> & { revision?: string };
export const expires = (row: Diagnostic) => row.created + 168 * 3600000;

export const fresh = (row: Diagnostic) => expires(row) > Date.now();

export const diagnosticContent = (input: Diagnostic) => {
  const row = report(input);
  const env = row.environment;
  const rows: [string, string][] = [
    ["Trace ID", row.traceId],
    ["Created", new Date(row.created).toISOString()],
    ["Module", row.module],
    ["Result", row.result],
    ["Stage", row.stage],
    ["Code", row.code ?? "—"],
    ["Causes", row.causes?.join(" → ") || "—"],
    ["Client", row.client],
    ["File type", row.type],
  ];
  if (env)
    rows.push(
      ["Loop", env.version],
      ["Node", env.node],
      ["System", [env.system, env.release, env.arch].join(" ")],
      ["Memory (MiB)", String(env.memoryMiB)],
    );
  if (row.updated !== undefined) rows.push(["Updated", new Date(row.updated).toISOString()]);
  for (const [label, value] of Object.entries({
    Schema: row.schemaVersion,
    Page: row.page,
    "PDF.js": row.parserVersion,
    Component: row.transfer?.component,
    Version: row.transfer?.version,
    Received: row.transfer?.received,
    Total: row.transfer?.total,
    Retries: row.transfer?.retries,
    "Last progress (ms)": row.transfer?.lastProgress,
    "HTTP status": row.transfer?.httpStatus,
    Reason: row.transfer?.reason,
    Bytes: row.bytes,
    Pages: row.pages,
    Encrypted: row.encrypted,
    Models: row.models,
    OCR: row.ocr,
    Backend: row.backend,
    "Elapsed (ms)": row.elapsedMs,
  }))
    if (value !== undefined) rows.push([label, String(value)]);
  rows.push(...evidenceRows(row));
  for (const [stage, step] of Object.entries(row.stages ?? {})) {
    const timing = [step.status, step.elapsedMs + " ms"];
    if (step.started !== undefined) timing.push(new Date(step.started).toISOString());
    rows.push([stage, timing.join("  ")]);
  }
  return diagnosticFields(rows);
};

export const diagnosticFields = (rows: [string, string][]) => {
  return { rows, text: rows.map(([label, value]) => label + "  " + value).join("\n") };
};

export const plain = (input: Diagnostic) => diagnosticContent(input).text;

// Keep the server's field order while excluding lookup and transport metadata.
const fields = new Set<string>([
  "schemaVersion",
  "page",
  "parserVersion",
  "resources",
  "parentTraceId",
  "exceptions",
  "pdfStep",
  "pdfTimings",
  "transfer",
  "traceId",
  "module",
  "created",
  "updated",
  "elapsedMs",
  "client",
  "environment",
  "type",
  "bytes",
  "pages",
  "encrypted",
  "models",
  "ocr",
  "backend",
  "stage",
  "result",
  "code",
  "causes",
  "stages",
] satisfies (keyof Diagnostic)[]);

const pick = (value: object, keys: string[]) =>
  Object.fromEntries(Object.entries(value).filter(([key]) => keys.includes(key)));
const steps = [
  "validation",
  "upload",
  "parse",
  "ocr",
  "storage",
  "chunk",
  "index",
  "embedding",
  "manifest",
  "download",
  "activation",
  "status",
];
export const report = (row: Diagnostic) => {
  const projected = pick(row, [...fields]);
  if (row.environment)
    projected.environment = pick(row.environment, [
      "system",
      "release",
      "arch",
      "memoryMiB",
      "version",
      "node",
    ]);
  if (row.resources)
    projected.resources = pick(row.resources, [
      "rssMiB",
      "heapUsedMiB",
      "freeMemoryMiB",
      "diskFreeMiB",
      "diskSampledAt",
    ]);
  if (row.exceptions)
    projected.exceptions = row.exceptions.map((item) =>
      pick(item, ["name", "code", "message", "parent", "stack"]),
    );
  if (row.pdfTimings)
    projected.pdfTimings = pick(row.pdfTimings, [
      "open",
      "metadata",
      "page",
      "text",
      "render",
      "recognize",
      "layout",
      "bookmarks",
    ]);
  if (row.transfer) {
    const transfer = pick(row.transfer, [
      "component",
      "version",
      "received",
      "total",
      "retries",
      "lastProgress",
      "httpStatus",
      "reason",
      "bytesPerSecond",
      "stalledMs",
      "timeline",
    ]);
    if (row.transfer.timeline)
      transfer.timeline = row.transfer.timeline.map((item) =>
        pick(item, [
          "kind",
          "phase",
          "at",
          "received",
          "status",
          "reason",
          "delayMs",
          "dnsMs",
          "connectMs",
          "tlsMs",
          "responseMs",
          "elapsedMs",
        ]),
      );
    projected.transfer = transfer;
  }
  if (row.stages)
    projected.stages = Object.fromEntries(
      Object.entries(row.stages)
        .filter(([key]) => steps.includes(key))
        .map(([key, step]) => [key, pick(step, ["started", "elapsedMs", "status"])]),
    );
  return projected as Diagnostic;
};

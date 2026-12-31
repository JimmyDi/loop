import { readFileSync } from "node:fs";
import { release, totalmem } from "node:os";

import { stages, fileTypes } from "../knowledge/diagnostics.ts";
import { type Stage, safeCodes, voiceStages } from "./codes.ts";
import { type ExceptionInfo, sanitizeException } from "./causes.ts";
import {
  type Resources,
  type PdfStep,
  type Transfer,
  number,
  projectResources,
  projectTransfer,
  projectTimings,
  pdfSteps,
} from "./details.ts";
export { type Stage, voiceStages } from "./codes.ts";
export type { Transfer } from "./details.ts";

export const lifetime = 168 * 3600000;

export const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const build = () => {
  for (const path of ["../package.json", "../../../../../package.json", "../../../package.json"]) {
    try {
      const info = JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
      if (info.name === "@loop-harness/loop") return info.version;
    } catch {
      /* Source and bundled layouts differ. */
    }
  }
  return "unknown";
};

const version = build();

const allowed = <T extends string>(value: unknown, choices: readonly T[], fallback: T): T =>
  choices.find((item) => item === value) ?? fallback;
export type DiagnosticRecord = {
  traceId: string;
  module: "knowledge" | "voice";
  schemaVersion?: 1;
  parentTraceId?: string;
  exceptions?: ExceptionInfo[];
  resources?: Resources;
  pdfStep?: PdfStep;
  pdfTimings?: Partial<Record<PdfStep, number>>;
  transfer?: Transfer;
  page?: number;
  parserVersion?: string;
  created: number;
  updated: number;
  elapsedMs: number;
  client: string;
  environment: {
    system: string;
    release: string;
    arch: string;
    memoryMiB: number;
    version: string;
    node: string;
  };
  type: string;
  bytes?: number;
  pages?: number;
  encrypted?: boolean;
  models: string;
  ocr: string;
  backend: string;
  stage: Stage;
  result: "running" | "failed" | "success" | "cancelled";
  code?: string;
  causes: string[];
  stages: Record<
    Stage,
    {
      status: "not_started" | "running" | "skipped" | "failed" | "success";
      elapsedMs: number;
      started?: number;
    }
  >;
};

const numericVersion = (v: unknown) =>
  typeof v === "string" && /^[0-9]{1,5}([.][0-9]{1,5}){1,3}$/.test(v) ? v : "unknown";
export const environment = () => ({
  system: process.platform,
  release: release().match(/^[0-9]+(?:[.][0-9]+){1,3}/)?.[0] ?? "unknown",
  arch: process.arch,
  memoryMiB: Math.round(totalmem() / 1048576),
  version,
  node: process.versions.node,
});

export const project = (r: DiagnosticRecord): DiagnosticRecord => {
  if (!uuid(r.traceId) || number(r.created) === undefined) throw new Error("invalid_trace");
  const e = r.environment;
  const steps = {} as DiagnosticRecord["stages"];
  const voice = r.module === "voice";
  const stepsForModule: readonly Stage[] = voice ? voiceStages : stages;
  for (const key of stepsForModule) {
    const s = r.stages[key];
    steps[key] = {
      status: allowed(s.status, ["running", "success", "skipped", "failed"], "not_started"),
      elapsedMs: number(s.elapsedMs) ?? 0,
      started: number(s.started),
    };
  }
  return {
    traceId: r.traceId,
    module: voice ? "voice" : "knowledge",
    schemaVersion: 1,
    page: number(r.page),
    parserVersion: r.parserVersion ? numericVersion(r.parserVersion) : undefined,
    parentTraceId:
      voice && uuid(r.parentTraceId) && r.parentTraceId !== r.traceId ? r.parentTraceId : undefined,
    exceptions:
      r.result === "failed" && Array.isArray(r.exceptions)
        ? r.exceptions.map(sanitizeException)
        : undefined,
    resources: r.result === "failed" && r.resources ? projectResources(r.resources) : undefined,
    pdfStep: !voice && r.pdfStep && pdfSteps.includes(r.pdfStep) ? r.pdfStep : undefined,
    pdfTimings: !voice && r.pdfTimings ? projectTimings(r.pdfTimings) : undefined,
    transfer: voice && r.transfer ? projectTransfer(r.transfer) : undefined,
    created: r.created,
    updated: number(r.updated) ?? r.created,
    elapsedMs: number(r.elapsedMs) ?? 0,
    client: allowed(r.client, ["desktop", "web"], "unknown"),
    environment: {
      system: allowed(e.system, ["win32", "darwin", "linux", "freebsd"], "unknown"),
      release: numericVersion(e.release),
      arch: allowed(e.arch, ["x64", "arm64", "arm", "ia32", "riscv64"], "unknown"),
      memoryMiB: number(e.memoryMiB) ?? 0,
      version: numericVersion(e.version),
      node: numericVersion(e.node),
    },
    type: allowed(r.type, fileTypes, "unknown"),
    bytes: number(r.bytes),
    pages: number(r.pages),
    encrypted: typeof r.encrypted === "boolean" ? r.encrypted : undefined,
    models: allowed(r.models, ["multilingual-e5-small:ready", "unavailable"], "unknown"),
    ocr: allowed(r.ocr, ["PP-OCRv5:ready", "unavailable"], "unknown"),
    backend: allowed(r.backend, ["ONNX Runtime"], "unknown"),
    stage: allowed(r.stage, stepsForModule, stepsForModule[0]!),
    result: allowed(r.result, ["failed", "success", "cancelled"], "running"),
    code: r.code === undefined ? undefined : allowed(r.code, safeCodes, "unknown"),
    causes: r.causes.map((c) => allowed(c, safeCodes, "unknown")),
    stages: steps,
  };
};

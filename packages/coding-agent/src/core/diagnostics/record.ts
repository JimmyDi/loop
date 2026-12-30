import { readFileSync } from "node:fs";
import { release, totalmem } from "node:os";

import {
  type Stage as KnowledgeStage,
  stages,
  codes,
  fileTypes,
} from "../knowledge/diagnostics.ts";

export const voiceStages = ["manifest", "download", "status", "activation"] as const;
export type Stage = KnowledgeStage | (typeof voiceStages)[number];
const components = ["engine", "asr", "vad", "tts"] as const;
const reasons = [
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "TimeoutError",
  "download_timeout",
  "download_incomplete",
  "download_failed",
  "download_range_invalid",
  "download_size_invalid",
  "resource_integrity_failed",
  "assets_unavailable",
  "download_source_rejected",
  "disk_space",
  "invalid_manifest",
  "download_redirect_limit",
  "resource_path_invalid",
  "invalid_resource",
];
export const safeCodes = [
  ...codes,
  ...reasons,
  ...reasons.map((code) => "voice_" + code),
  ...voiceStages.map((stage) => stage + "_failed"),
  "voice_engine_unavailable",
  "voice_release_unavailable",
  "voice_release_manifest_invalid",
];
export type Transfer = {
  component: string;
  version?: string;
  received: number;
  total: number;
  retries: number;
  lastProgress?: number;
  httpStatus?: number;
  reason?: string;
};
export const capacity = 512;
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

const number = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= 8640000000000000
    ? v
    : undefined;
const allowed = <T extends string>(value: unknown, choices: readonly T[], fallback: T): T =>
  choices.find((item) => item === value) ?? fallback;
export type DiagnosticRecord = {
  traceId: string;
  module: "knowledge" | "voice";
  schemaVersion?: 1;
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
    transfer:
      voice && r.transfer
        ? {
            component: allowed(r.transfer.component, components, "unknown"),
            version: r.transfer.version
              ? allowed(
                  r.transfer.version,
                  ["2023-02-20-98590b7", "int8-c36d490", "1.1-155831f"],
                  numericVersion(r.transfer.version),
                )
              : undefined,
            received: number(r.transfer.received) ?? 0,
            total: number(r.transfer.total) ?? 0,
            retries: number(r.transfer.retries) ?? 0,
            lastProgress: number(r.transfer.lastProgress),
            httpStatus: number(r.transfer.httpStatus),
            reason: r.transfer.reason ? allowed(r.transfer.reason, reasons, "unknown") : undefined,
          }
        : undefined,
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
    causes: r.causes.slice(0, 5).map((c) => allowed(c, safeCodes, "unknown")),
    stages: steps,
  };
};

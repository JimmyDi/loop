import { stages, modelState } from "../knowledge/diagnostics.ts";
import { type DiagnosticRecord, voiceStages } from "./record.ts";

export type Attempt = {
  module?: "knowledge" | "voice";
  traceId?: unknown;
  parentTraceId?: string;
  client?: unknown;
  type?: unknown;
  bytes?: unknown;
  created?: unknown;
  models?: unknown;
  ocr?: unknown;
};

export const initialFields = (
  input: Attempt,
): Omit<DiagnosticRecord, "traceId" | "created" | "updated" | "environment"> => ({
  module: input.module === "voice" ? "voice" : "knowledge",
  elapsedMs: 0,
  stage: input.module === "voice" ? "manifest" : "validation",
  result: "running",
  causes: [],
  client: typeof input.client === "string" ? input.client : "unknown",
  type: typeof input.type === "string" ? input.type : "unknown",
  bytes: typeof input.bytes === "number" ? input.bytes : undefined,
  backend: input.module === "voice" ? "unknown" : "ONNX Runtime",
  models: modelState(input.models),
  ocr: input.ocr === true ? "PP-OCRv5:ready" : input.ocr === false ? "unavailable" : "unknown",
  stages: Object.fromEntries(
    (input.module === "voice" ? voiceStages : stages).map((stage) => [
      stage,
      { status: "not_started", elapsedMs: 0 },
    ]),
  ) as DiagnosticRecord["stages"],
});

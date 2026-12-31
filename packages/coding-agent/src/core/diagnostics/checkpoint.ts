import { initialFields } from "./attempt.ts";
import { type DiagnosticRecord, uuid } from "./record.ts";

export type Checkpoint = Pick<
  DiagnosticRecord,
  "traceId" | "parentTraceId" | "module" | "created" | "stage"
>;

export const resumeCheckpoint = (data: Checkpoint, now: number): DiagnosticRecord => {
  const { traceId, module, created, stage } = data;
  const fields = initialFields({ module });
  if (
    !uuid(traceId) ||
    !Number.isSafeInteger(created) ||
    created < 0 ||
    created > now ||
    fields.module !== module ||
    typeof stage !== "string" ||
    !Object.hasOwn(fields.stages, stage)
  ) {
    throw new Error("invalid_checkpoint");
  }
  fields.stages[stage].status = "running";
  // A checkpoint cannot describe the previous process's environment or stage timings.
  return {
    ...fields,
    traceId,
    parentTraceId: data.parentTraceId,
    module,
    created,
    updated: created,
    stage,
    models: "unknown",
    ocr: "unknown",
    backend: "unknown",
    environment: {
      system: "unknown",
      release: "unknown",
      arch: "unknown",
      memoryMiB: 0,
      version: "unknown",
      node: "unknown",
    },
  };
};

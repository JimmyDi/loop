import { initialFields } from "./attempt";
import { type DiagnosticRecord, uuid } from "./record";

export type Checkpoint = Pick<DiagnosticRecord, "traceId" | "module" | "created" | "stage">;

export const resumeCheckpoint = (data: Checkpoint): DiagnosticRecord => {
  const { traceId, module, created, stage } = data;
  const fields = initialFields({ module });
  if (
    !uuid(traceId) ||
    !Number.isSafeInteger(created) ||
    created < 0 ||
    created > Date.now() ||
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

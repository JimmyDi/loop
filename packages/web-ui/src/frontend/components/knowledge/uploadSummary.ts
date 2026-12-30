import { ApiError } from "../../lib/api";
import type { UploadBatch } from "./upload";

export const uploadSummary = (entries: UploadBatch["entries"]) => {
  let imported = 0;
  let failures = 0;
  let indexing = 0;
  let setup = false;
  for (const { state, error, retryIndex } of entries) {
    if (state === "success") imported++;
    if (state !== "failed") continue;
    if (retryIndex) {
      indexing++;
      imported++;
      continue;
    }
    failures++;
    if (
      error instanceof ApiError &&
      ["knowledge_ocr_required", "knowledge_ocr_failed"].includes(error.code)
    )
      setup = true;
  }
  return { imported, failures, setup, indexing };
};

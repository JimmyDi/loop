import { safeCodes } from "./record";

export const causes = (error: unknown) => {
  const result: string[] = [];
  try {
    for (let n = 0; n < 5 && error instanceof Error; n++) {
      const code = ["code" in error ? error.code : null, error.name, error.message].find(
        (value) => typeof value === "string" && safeCodes.includes(value),
      );
      result.push(
        typeof code === "string"
          ? code
          : error.message === "Invalid inference output"
            ? "knowledge_inference_failed"
            : error.message === "Invalid embeddings"
              ? "invalid_embeddings"
              : "unknown",
      );
      error = error.cause;
    }
  } catch {
    /* A third-party error may have throwing accessors. */
  }
  return result.filter((code) => code !== "unknown");
};

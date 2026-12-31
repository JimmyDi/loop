import type { Diagnostic } from "../../../shared/diagnostics";
import { api, ApiError } from "../../lib/api";
import { hasDesktopBrowser } from "../../lib/desktop-browser";

export const newTraceId = () => {
  try {
    return crypto.randomUUID();
  } catch {
    const bytes = new Uint8Array(16);
    try {
      crypto.getRandomValues(bytes);
    } catch {
      // A correlation ID confers no access. Keep the import usable without Web Crypto.
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6]! & 15) | 64;
    bytes[8] = (bytes[8]! & 63) | 128;
    return Array.from(
      bytes,
      (value, index) =>
        ([4, 6, 8, 10].includes(index) ? "-" : "") + value.toString(16).padStart(2, "0"),
    ).join("");
  }
};

export const attempt = (file: File) => {
  const created = Date.now();
  const client = hasDesktopBrowser() ? "desktop" : "web";
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const type = ["pdf", "docx", "xlsx", "pptx", "txt", "ts", "text", "csv", "md", "json"].includes(
    extension,
  )
    ? extension
    : "unknown";
  const traceId = newTraceId();
  const headers = {
    "x-loop-trace": traceId,
    "x-loop-created": String(created),
    "x-loop-client": client,
    "x-loop-size": String(file.size),
  };
  const failure = async (error: unknown, local?: string): Promise<Diagnostic> => {
    if (error instanceof ApiError && error.diagnostic?.result === "failed") return error.diagnostic;
    const known = [
      "knowledge_models_required",
      "knowledge_ocr_required",
      "knowledge_ocr_failed",
      "knowledge_upload_too_large",
      "knowledge_text_too_large",
      "knowledge_no_text",
      "invalid_document",
    ];
    const code =
      local ??
      (error instanceof ApiError
        ? known.includes(error.code)
          ? error.code
          : "upload_failed"
        : "network");
    const stage = code.startsWith("knowledge_ocr_")
      ? "ocr"
      : code === "network" || code === "upload_failed"
        ? "upload"
        : code === "knowledge_text_too_large" || code === "knowledge_no_text"
          ? "parse"
          : "validation";
    const fallback: Diagnostic = {
      module: "knowledge",
      created,
      traceId,
      client,
      type,
      bytes: file.size,
      stage,
      result: "failed",
      code,
    };
    try {
      const signal = AbortSignal.timeout(1500);
      if (!local && error instanceof ApiError) return fallback;
      const row = await api<Diagnostic>("/diagnostics", {
        method: "POST",
        headers,
        body: JSON.stringify({ type, code }),
        signal,
      });
      if (row?.result === "failed") return row;
    } catch {
      /* Keep the original failure available offline. */
    }
    return fallback;
  };
  return { headers, failure };
};

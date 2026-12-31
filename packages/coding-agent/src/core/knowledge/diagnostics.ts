import { extname } from "node:path";

export const stages = [
  "validation",
  "upload",
  "parse",
  "ocr",
  "storage",
  "chunk",
  "index",
  "embedding",
] as const;

export type Stage = (typeof stages)[number];

export const codes = [
  "knowledge_text_too_large",
  "knowledge_upload_too_large",
  "knowledge_no_text",
  "knowledge_integrity_failed",
  "knowledge_runtime_missing",
  "knowledge_inference_failed",
  "knowledge_invalid_ocr_output",
  "knowledge_invalid_page",
  "knowledge_ocr_required",
  "knowledge_ocr_failed",
  "knowledge_models_required",
  "invalid_document",
  "binary_required",
  "knowledge_batch_missing",
  "knowledge_batch_busy",
  "ERR_ENCODING_INVALID_ENCODED_DATA",
  "ERR_SQLITE_ERROR",
  "ENOSPC",
  "EACCES",
  "ENOMEM",
  "ETIMEDOUT",
  "InvalidPDFException",
  "MissingPDFException",
  "FormatError",
  "UnknownErrorException",
  "UnexpectedResponseException",
  "PasswordException",
  "rolled_back",
  "AbortError",
  "interrupted",
  "network",
  "invalid_embeddings",
  "unknown",
  ...stages.map((stage) => stage + "_failed"),
];

export const fileTypes = ["pdf", "docx", "xlsx", "pptx", "txt", "ts", "md", "csv", "json", "text"];

export const fileType = (name: string) => {
  const type = extname(name.trim()).slice(1).toLowerCase();
  return fileTypes.includes(type) ? type : "unknown";
};

export const modelState = (ready: unknown) =>
  ready === true ? "multilingual-e5-small:ready" : ready === false ? "unavailable" : "unknown";

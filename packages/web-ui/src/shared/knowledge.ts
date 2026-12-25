import { isTextFileName, TEXT_FILE_ACCEPT } from "./prompt-files";

const formats = [".docx", ".pdf", ".xlsx", ".pptx"];
export const knowledgeAccept = [TEXT_FILE_ACCEPT, ...formats].join(",");
export const isKnowledgeFile = (name: string) =>
  isTextFileName(name) || formats.some((extension) => name.toLowerCase().endsWith(extension));

export type ModelStatus = {
  installed: boolean;
  phase: "idle" | "installing" | "error" | "paused";
  progress?: { current: string; received: number; total: number };
  error?: string;
  components: {
    role: "embedding" | "reranking" | "detection" | "recognition";
    name: string;
    bytes: number;
    received: number;
    active: boolean;
  }[];
};

export const knowledgeModelsReady = (status?: ModelStatus) =>
  status?.installed === true && status.phase === "idle";

export type LibraryIndexStatus = {
  id: string;
  ready: boolean;
  embedding?: { done: number; total: number; failed: boolean };
};

export type TaskSource = LibraryIndexStatus & KnowledgeSource;

export type KnowledgeSource = {
  id: string;
  name: string;
  originalPdf?: boolean;
  pageStarts?: number[];
  lines?: number;
};

export type LibraryDocument = TaskSource & {
  size: number;
  created: number;
};

export type LibrarySnapshot = {
  documents: LibraryDocument[];
  total: number;
  pageSize: number;
  nextCursor?: string;
  models: ModelStatus;
  limits: { uploadBytes: number; documentBytes: number; nameCharacters: number; documents: number };
};

export const embeddingPollInterval = (sources?: readonly LibraryIndexStatus[]) =>
  sources?.some(({ embedding }) => embedding && !embedding.failed) ? 1500 : false;

export type KnowledgePageProgress = { page: number; total: number };
export type KnowledgeUpload = { id: string } | ({ job: string } & KnowledgePageProgress);

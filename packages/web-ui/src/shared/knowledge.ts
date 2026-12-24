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
    role: "embedding" | "reranking";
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

export type TaskSource = LibraryIndexStatus & { name: string };

export type KnowledgeSource = Pick<TaskSource, "id" | "name">;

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

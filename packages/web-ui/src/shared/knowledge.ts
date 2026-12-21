export type ModelStatus = {
  installed: boolean;
  phase: "idle" | "installing" | "error" | "paused";
  progress?: { current: string; received: number; total: number };
  error?: string;
  components: { role: "embedding" | "reranking"; name: string; bytes: number }[];
};

export type TaskSource = {
  id: string;
  name: string;
  ready: boolean;
  embedding?: { done: number; total: number; failed: boolean };
};

export type LibraryDocument = TaskSource & {
  size: number;
  created: number;
  viewed: number | null;
};

export type LibrarySnapshot = {
  documents: LibraryDocument[];
  models: ModelStatus;
  limits: { documentBytes: number; nameCharacters: number; documents: number };
};

export const embeddingPollInterval = (sources?: readonly TaskSource[]) =>
  sources?.some(({ embedding }) => embedding && !embedding.failed) ? 1500 : false;

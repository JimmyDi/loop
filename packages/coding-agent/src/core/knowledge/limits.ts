export type IndexingMode = "wait" | "background";

export const knowledgeLimits = {
  uploadBytes: 1024 * 1024 * 1024,
  documentBytes: 20 * 1024 * 1024,
  documents: 500,
  nameCharacters: 240,
  passageCharacters: 400,
  overlapCharacters: 48,
  batchSize: 8,
  candidates: 30,
  results: 5,
  toolItems: 25,
  readCharacters: 12000,
  queryCharacters: 512,
  previewCharacters: 200,
} as const;

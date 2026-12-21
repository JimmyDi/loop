export type IndexingMode = "wait" | "background";

export const knowledgeLimits = {
  documentBytes: 4 * 1024 * 1024,
  documents: 500,
  nameCharacters: 240,
  passageCharacters: 400,
  overlapCharacters: 48,
  batchSize: 8,
  candidates: 30,
  results: 5,
  queryCharacters: 512,
  previewCharacters: 200,
} as const;

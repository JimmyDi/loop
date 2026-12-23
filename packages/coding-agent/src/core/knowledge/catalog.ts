import { createHash } from "node:crypto";
import { join } from "node:path";

export type Asset = { path: string; bytes: number; sha256: string };
export type Installation = { engine: Asset; runtime: Asset[]; version: string };
export const platform = process.platform + "-" + process.arch;
export const version = "1.0.0";
export const executable =
  "loop-knowledge-" + platform + (process.platform === "win32" ? ".exe" : "");
export const release =
  "https://github.com/JimmyDi/loop/releases/download/knowledge-v" + version + "/";
export const installedDirectory = (agentDir: string) =>
  join(agentDir, "knowledge", "models", version, platform);

const embeddingFiles: Asset[] = [
  {
    path: "e5.onnx",
    bytes: 118054593,
    sha256: "4d24e2bc01a447951524466ef533e52944bf48509e6552810bcee1a2711cb02c",
  },
  {
    path: "e5-tokenizer.json",
    bytes: 17082730,
    sha256: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
  },
];
const rankingFiles: Asset[] = [
  {
    path: "rerank.onnx",
    bytes: 118620017,
    sha256: "1825907d6c1a9001ff78124780bbde20a614a8c3df3b63409cf3c72c6fe5c8b4",
  },
  {
    path: "rerank-tokenizer.json",
    bytes: 17082660,
    sha256: "62c24cdc13d4c9952d63718d6c9fa4c287974249e16b7ade6d5a85e7bbb75626",
  },
];
export const components = [
  { role: "embedding", name: "multilingual-e5-small · INT8", files: embeddingFiles },
  { role: "reranking", name: "mmarco-mMiniLMv2-L12-H384-v1 · INT8", files: rankingFiles },
] as const;
export const modelFiles = components.flatMap((component) => component.files);

export const embedding = {
  dimensions: 384,
  passagePrefix: "passage: ",
  queryPrefix: "query: ",
  // Bump the encoding version when the passage prefix or pooling changes.
  id: createHash("sha256")
    .update(JSON.stringify([embeddingFiles, "e5-mean-v1"]))
    .digest("hex"),
} as const;

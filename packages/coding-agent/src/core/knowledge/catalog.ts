import { createHash } from "node:crypto";
import { join } from "node:path";

export type Asset = { path: string; bytes: number; sha256: string };
export type Installation = {
  engine: Asset;
  runtime: Asset[];
  version: string;
  modelVersion?: string;
};
export const platform = process.platform + "-" + process.arch;
export const version = "1.1.0";
export type ModelGroup = "search" | "ocr";
// Keep the original search layout so existing weights and partial downloads survive engine upgrades.
export const modelVersions = { search: "1.0.0", ocr: "1.0.0" } as const;
export const supportsEngine = (group: ModelGroup, engineVersion: string) =>
  engineVersion === version || (group === "search" && engineVersion === "1.0.0");

export const executable =
  "loop-knowledge-" + platform + (process.platform === "win32" ? ".exe" : "");
export const release =
  "https://github.com/JimmyDi/loop/releases/download/knowledge-v" + version + "/";
export const installedDirectory = (agentDir: string, group: ModelGroup = "search") =>
  join(
    agentDir,
    "knowledge",
    "models",
    group === "search" ? "" : group,
    modelVersions[group],
    platform,
  );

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
  { role: "embedding", name: "multilingual-e5-small", files: embeddingFiles },
  { role: "reranking", name: "mmarco-mMiniLMv2-L12-H384-v1", files: rankingFiles },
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

export const ocrComponents = [
  {
    role: "detection",
    name: "PP-OCRv5 Mobile Det",
    files: [
      {
        path: "ocr-det.onnx",
        bytes: 4819576,
        sha256: "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae",
      },
    ],
  },
  {
    role: "recognition",
    name: "PP-OCRv5 Mobile Rec",
    files: [
      {
        path: "ocr-rec.onnx",
        bytes: 16631306,
        sha256: "5825fc7ebf84ae7a412be049820b4d86d77620f204a041697b0494669b1742c5",
      },
    ],
  },
] as const;
export const ocrFiles: Asset[] = ocrComponents.flatMap<Asset>((component) => component.files);
export const filesFor = (group: ModelGroup) => (group === "search" ? modelFiles : ocrFiles);

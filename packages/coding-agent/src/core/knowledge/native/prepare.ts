import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { hashFile, matchesResource } from "../../resources/file-integrity";
import { executable, modelFiles, ocrFiles, version } from "../catalog";

const [mode, output, binary] = process.argv.slice(2);
if (
  process.env.GITHUB_REF_TYPE === "tag" &&
  process.env.GITHUB_REF_NAME !== "knowledge-v" + version
)
  throw new Error("Knowledge release tag does not match the catalog version");
if (!output) throw new Error("Specify output directory");
await mkdir(output, { recursive: true });
if (mode === "engine" && binary) {
  const file = join(output, executable);
  await copyFile(binary, file);
  await writeFile(
    file + ".json",
    JSON.stringify({
      path: executable,
      bytes: (await stat(file)).size,
      sha256: await hashFile(file),
    }),
  );
} else if (mode === "models") {
  const ocr = "RapidAI/RapidOCR/resolve/64de4be82d6cf31eb19986353f09e977c361d8bd/onnx/PP-OCRv5/";
  const sources: Record<string, string> = {
    "ocr-det.onnx": ocr + "det/ch_PP-OCRv5_det_mobile.onnx",
    "ocr-rec.onnx": ocr + "rec/ch_PP-OCRv5_rec_mobile.onnx",
    "e5.onnx":
      "Xenova/multilingual-e5-small/resolve/252d0dcb679dda2c7b6fd5bbfed15df3c7feaebf/onnx/model_int8.onnx",
    "e5-tokenizer.json":
      "Xenova/multilingual-e5-small/resolve/a68f91cc31363a52c34be8cd041f2cdb10c44017/tokenizer.json",
    "rerank.onnx":
      "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1/resolve/3b5725bb68e4d802f88256c21011e17e5412de57/onnx/model_qint8_arm64.onnx",
    "rerank-tokenizer.json":
      "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1/resolve/3b5725bb68e4d802f88256c21011e17e5412de57/tokenizer.json",
  };
  for (const file of [...modelFiles, ...ocrFiles]) {
    const path = resolve(output, file.path);
    if (!(await matchesResource(path, file)))
      execFileSync("curl", [
        "--fail",
        "--location",
        "--proto",
        "=https",
        "--retry",
        "3",
        "--output",
        path,
        "https://modelscope.cn/models/" + sources[file.path],
      ]);
    if (!(await matchesResource(path, file))) throw new Error("Invalid model download");
  }
} else throw new Error("Expected engine or models");

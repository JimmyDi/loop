import { runtimeFiles } from "../../onnx-runtime/files";
import type { VoiceComponent } from "./resource-types";

export const runtimeId = (platform: string) => "onnxruntime-" + platform;

export const splitEngineFiles = (files: VoiceComponent["files"], platform: string) => {
  const runtime = runtimeFiles(files, platform);
  return { engine: files.filter((file) => !runtime.includes(file)), runtime };
};

export const validArchive = (
  archive: { bytes: number; expandedBytes: number; sha256: string } | undefined,
  files: VoiceComponent["files"],
): boolean =>
  !!archive &&
  files.length > 0 &&
  Number.isSafeInteger(archive.bytes) &&
  archive.bytes > 0 &&
  archive.bytes <= 512 * 1024 * 1024 &&
  typeof archive.sha256 === "string" &&
  /^[a-f0-9]{64}$/.test(archive.sha256) &&
  archive.expandedBytes === files.reduce((sum, file) => sum + file.bytes, 0);

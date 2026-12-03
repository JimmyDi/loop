import { extname } from "node:path";

import { readBoundedFile } from "./file-bytes";

export const readImageLimit = 3 * 1024 * 1024;
export const readModelImageLimit = 4;

const formats = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
]);

export const imageMimeType = (name: string) => formats.get(extname(name).toLowerCase());

const detectImage = (bytes: Buffer) => {
  const header = bytes.subarray(0, 12).toString("latin1");
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (header.startsWith("GIF87a") || header.startsWith("GIF89a")) return "image/gif";
  if (header.startsWith("RIFF") && header.slice(8) === "WEBP") return "image/webp";
};

export const imageContent = (name: string, bytes: Buffer) => {
  const mimeType = imageMimeType(name);
  if (!mimeType || detectImage(bytes) !== mimeType)
    throw new Error("Image format does not match the file name");
  if (bytes.length > readImageLimit) throw new Error("Image exceeds the 3 MiB read limit");
  return { type: "image" as const, mimeType, data: bytes.toString("base64") };
};

export const readImageFile = async (
  path: string,
  signal: AbortSignal,
  limit = readImageLimit,
  noFollow = false,
) => imageContent(path, await readBoundedFile(path, limit, signal, noFollow));

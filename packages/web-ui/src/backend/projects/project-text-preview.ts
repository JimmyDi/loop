import type { FileHandle } from "node:fs/promises";

import type { ProjectFilePreview } from "../../shared/project-files";
import { HttpError } from "../http/errors";

const textLimit = 512 * 1024;
const jsonPageSize = 64 * 1024;

export const projectTextPreview = async (
  file: FileHandle,
  size: bigint,
  paged: boolean,
  start: number,
): Promise<ProjectFilePreview> => {
  if (start && (!paged || BigInt(start) >= size || !Number.isSafeInteger(start + jsonPageSize)))
    throw new HttpError(416, "project_file_offset_unavailable");
  const limit = paged ? jsonPageSize : textLimit;
  if (!paged && size > BigInt(limit)) return { kind: "too-large" };

  const buffer = Buffer.alloc(limit + 1);
  let length = 0;
  while (length < buffer.length) {
    const { bytesRead } = await file.read(buffer, length, buffer.length - length, start + length);
    if (!bytesRead) break;
    length += bytesRead;
  }

  let end = length;
  if (length > limit) {
    if (!paged) return { kind: "too-large" };
    const newline = buffer.lastIndexOf(10, limit - 1);
    end = newline >= limit * 0.75 ? newline + 1 : limit;
    // A page can end inside a long minified line. Keep the next UTF-8 character intact.
    while (end > limit - 4 && (buffer[end]! & 0xc0) === 0x80) end -= 1;
  }
  const content = buffer.subarray(0, end);
  if (content.some((byte) => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13))
    return { kind: "unsupported" };
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: start > 0 }).decode(content);
    return length > end ? { kind: "text", text, nextOffset: start + end } : { kind: "text", text };
  } catch {
    return { kind: "unsupported" };
  }
};

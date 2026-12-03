import { constants } from "node:fs";
import { open } from "node:fs/promises";

export const readBoundedFile = async (
  path: string,
  limit: number,
  signal: AbortSignal,
  noFollow = false,
) => {
  signal.throwIfAborted();
  const flags = constants.O_RDONLY | constants.O_NONBLOCK | (noFollow ? constants.O_NOFOLLOW : 0);
  const file = await open(path, flags);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error("Expected a regular file");
    if (stat.size > limit) throw new Error("File exceeds the read size limit");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, end: limit, signal })) {
      size += chunk.length;
      if (size > limit) throw new Error("File exceeds the read size limit");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } finally {
    await file.close();
  }
};

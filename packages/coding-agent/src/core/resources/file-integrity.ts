import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";

export const hashFile = async (file: string, signal?: AbortSignal): Promise<string> => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest("hex");
};

export const matchesResource = async (
  path: string,
  file: { bytes: number; sha256: string },
): Promise<boolean> => {
  try {
    const stat = await lstat(path);
    return (
      stat.isFile() &&
      !stat.isSymbolicLink() &&
      stat.size === file.bytes &&
      (await hashFile(path)) === file.sha256
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
};

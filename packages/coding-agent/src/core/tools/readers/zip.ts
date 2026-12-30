import { close, constants, fstat, open } from "node:fs";
import { extname } from "node:path";
import { addAbortSignal } from "node:stream";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";
import { fromFdPromise } from "yauzl";
import type { Entry, ZipFile } from "yauzl";

const openFd = promisify(open);
const closeFd = promisify(close);
const statFd = promisify(fstat);
const maxEntries = 10_000;
export const zipTextLimit = 8 * 1024 * 1024;

export const zipEntryKind = (entry: Entry) => {
  const unixType = (entry.externalFileAttributes >>> 16) & 0xf000;
  if (entry.fileName.endsWith("/") || unixType === 0x4000) return "directory";
  if (unixType !== 0 && unixType !== 0x8000) return "special";
  return "file";
};

export const withZip = async <T>(
  path: string,
  signal: AbortSignal,
  use: (entries: Entry[], zip: ZipFile) => Promise<T> | T,
): Promise<T> => {
  signal.throwIfAborted();
  const fd = await openFd(path, constants.O_RDONLY | constants.O_NONBLOCK);
  let zip: ZipFile | undefined;
  try {
    if (!(await statFd(fd)).isFile()) throw new Error("Expected a regular ZIP file");
    try {
      zip = await fromFdPromise(fd, { autoClose: false, strictFileNames: true });
    } catch (error) {
      if (extname(path).toLowerCase() !== ".docx") throw error;
      throw new Error(
        "Cannot open DOCX archive. Encrypted or malformed Word documents are unsupported.",
        { cause: error },
      );
    }
    if (zip.entryCount > maxEntries) throw new Error("ZIP has more than 10,000 entries");
    const entries: Entry[] = [];
    for await (const entry of zip.eachEntry()) {
      signal.throwIfAborted();
      if (entry.fileName.length > 1024) throw new Error("ZIP entry name is too long");
      entries.push(entry);
    }
    signal.throwIfAborted();
    return await use(entries, zip);
  } finally {
    if (zip) zip.close();
    else await closeFd(fd);
  }
};

export async function* zipChunks(
  zip: ZipFile,
  entries: Entry[],
  name: string,
  limit: number,
  signal: AbortSignal,
) {
  const matches = entries.filter((entry) => entry.fileName === name);
  if (matches.length > 1) throw new Error("ZIP has duplicate entries with that name");
  const entry = matches[0];
  if (!entry || zipEntryKind(entry) !== "file") throw new Error("ZIP file entry not found");
  if (entry.isEncrypted()) throw new Error("Encrypted ZIP entries are unsupported");
  if (entry.uncompressedSize > limit) throw new Error("ZIP entry exceeds the read size limit");
  signal.throwIfAborted();
  const stream = addAbortSignal(signal, await zip.openReadStreamPromise(entry));
  let size = 0;
  let checksum = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error("ZIP entry exceeds the read size limit");
    checksum = crc32(chunk, checksum);
    yield chunk as Buffer;
  }
  if (checksum !== entry.crc32) throw new Error("ZIP entry checksum mismatch");
}

export const readZipEntry = async (...args: Parameters<typeof zipChunks>) => {
  const chunks: Buffer[] = [];
  for await (const chunk of zipChunks(...args)) chunks.push(chunk);
  return Buffer.concat(chunks);
};

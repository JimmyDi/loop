import { constants, createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, realpath, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";

import { artifactIdPattern, isArtifactFilename } from "./session-artifacts";

const attachmentDirectory = (sessionFile: string, sourceId: string, artifactId: string) => {
  if (!artifactIdPattern.test(sourceId) || !artifactIdPattern.test(artifactId))
    throw new Error("Invalid artifact attachment IDs");
  return join(dirname(sessionFile), "attachments", sourceId, artifactId);
};

export const findArtifactAttachment = async (
  sessionFile: string,
  sourceId: string,
  artifactId: string,
) => {
  const directory = attachmentDirectory(sessionFile, sourceId, artifactId);
  const files = await readdir(directory, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  const entry = files.length === 1 ? files[0] : undefined;
  if (!entry?.isFile() || !isArtifactFilename(entry.name)) return;
  const root = await realpath(dirname(sessionFile));
  const path = join(root, "attachments", sourceId, artifactId, entry.name);
  if ((await realpath(path).catch(() => undefined)) === path) return { name: entry.name, path };
};

const publishAttachment = async (
  sessionFile: string,
  sourceId: string,
  artifactId: string,
  name: string,
  write: (path: string) => Promise<void>,
) => {
  if (!isArtifactFilename(name)) throw new Error("Invalid attachment filename");
  const directory = attachmentDirectory(sessionFile, sourceId, artifactId);
  const parent = dirname(directory);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(join(parent, ".staging-"));
  try {
    await write(join(temporary, name));
    try {
      await rename(temporary, directory);
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? ""))
        throw error;
    }
    const saved = await findArtifactAttachment(sessionFile, sourceId, artifactId);
    if (saved?.name !== name) throw new Error("Attachment storage conflict");
    return saved;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
};

export const saveArtifactAttachment = (
  sessionFile: string,
  sourceId: string,
  artifactId: string,
  source: { name: string; path: string },
) =>
  publishAttachment(sessionFile, sourceId, artifactId, source.name, (path) =>
    copyFile(source.path, path, constants.COPYFILE_EXCL),
  );

export const saveUploadedAttachment = (
  sessionFile: string,
  sessionId: string,
  uploadId: string,
  name: string,
  bytes: AsyncIterable<Uint8Array>,
  signal: AbortSignal,
) =>
  publishAttachment(sessionFile, sessionId, uploadId, name, async (path) => {
    await pipeline(bytes, createWriteStream(path, { flags: "wx", mode: 0o600 }), { signal });
    signal.throwIfAborted();
  });

export const discardUploadedAttachments = async (sessionFile: string, sessionId: string) => {
  const root = await realpath(dirname(sessionFile)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!root || !artifactIdPattern.test(sessionId)) return;
  const directory = join(root, "attachments");
  const resolved = await realpath(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (resolved === directory)
    await rm(join(directory, sessionId), { force: true, recursive: true });
};

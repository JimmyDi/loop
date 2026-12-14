import { constants } from "node:fs";
import { copyFile, mkdir, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

export type SessionArtifact = {
  id: string;
  path: string;
  name: string;
  mimeType?: string;
  size: number;
  createdAt: string;
  favoritedAt?: string;
};

export const artifactIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const isArtifactFilename = (name: string) =>
  !!name &&
  name.length <= 255 &&
  !name.includes("/") &&
  !name.includes("\\") &&
  [...name].every((char) => char.charCodeAt(0) >= 32) &&
  name !== "." &&
  name !== "..";
const inside = (root: string, path: string) => {
  const child = relative(root, path);
  return !!child && child !== ".." && !child.startsWith(".." + sep) && !isAbsolute(child);
};

const mediaTypes: Readonly<Record<string, string>> = {
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".m4a": "audio/mp4",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".oga": "audio/ogg",
  ".ogg": "audio/ogg",
  ".ogv": "video/ogg",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webp": "image/webp",
};

const validPath = (artifact: SessionArtifact): boolean => {
  const [kind, generation, name, extra] = artifact.path.split("/");
  return (
    kind === "artifacts" &&
    !!generation &&
    artifactIdPattern.test(generation) &&
    !!name &&
    isArtifactFilename(name) &&
    name === artifact.name &&
    extra === undefined
  );
};

export const validateArtifacts = (value: SessionArtifact[] | undefined): void => {
  if (value === undefined) return;
  if (
    !Array.isArray(value) ||
    value.some(
      (entry) =>
        !entry ||
        typeof entry.id !== "string" ||
        !artifactIdPattern.test(entry.id) ||
        typeof entry.path !== "string" ||
        !validPath(entry) ||
        !Number.isSafeInteger(entry.size) ||
        entry.size < 0 ||
        typeof entry.createdAt !== "string" ||
        !Number.isFinite(Date.parse(entry.createdAt)) ||
        (entry.mimeType !== undefined && typeof entry.mimeType !== "string") ||
        (entry.favoritedAt !== undefined && !Number.isFinite(Date.parse(entry.favoritedAt))),
    ) ||
    new Set(value.map(({ id }) => id)).size !== value.length
  )
    throw new Error("Invalid session artifacts");
};

export const stageArtifacts = async (
  sessionFile: string,
  cwd: string,
  paths: string[],
  protectedRoots: readonly string[],
) => {
  if (!paths.length || paths.length > 32) throw new Error("Register between 1 and 32 files");
  const root = await realpath(cwd);
  const protectedPaths = await Promise.all(
    protectedRoots.map((path) => realpath(path).catch(() => resolve(path))),
  );
  const sources = await Promise.all(
    paths.map(async (path) => {
      const source = await realpath(resolve(root, path));
      const name = basename(path);
      const info = await stat(source);
      if (
        !inside(root, source) ||
        protectedPaths.some((path) => path === source || inside(path, source)) ||
        !isArtifactFilename(name) ||
        !info.isFile() ||
        info.size > 512 * 1024 * 1024
      )
        throw new Error("Artifact must be a regular workspace file of at most 512 MiB");
      return { source, name, size: info.size };
    }),
  );
  if (
    new Set(sources.map(({ name }) => name.normalize("NFC").toLowerCase())).size !== sources.length
  )
    throw new Error("Register same-named files in separate batches");
  const generation = crypto.randomUUID();
  const directory = join(dirname(sessionFile), "artifacts", generation);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    const artifacts: SessionArtifact[] = [];
    for (const { source, name, size } of sources) {
      await copyFile(source, join(directory, name), constants.COPYFILE_EXCL);
      artifacts.push({
        id: crypto.randomUUID(),
        path: ["artifacts", generation, name].join("/"),
        name,
        mimeType: mediaTypes[extname(name).toLowerCase()] ?? "application/octet-stream",
        size,
        createdAt: new Date().toISOString(),
      });
    }
    return { artifacts, discard: () => rm(directory, { recursive: true, force: true }) };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
};

export const resolveArtifact = async (sessionFile: string, artifact: SessionArtifact) => {
  if (!validPath(artifact)) throw new Error("Invalid artifact path");
  const directory = await realpath(dirname(sessionFile));
  const target = join(directory, ...artifact.path.split("/"));
  if ((await realpath(target)) !== target) throw new Error("Invalid artifact file");
  return target;
};

export const stageArtifactRemoval = async (sessionFile: string, artifact: SessionArtifact) => {
  try {
    const file = await resolveArtifact(sessionFile, artifact);
    if (!(await stat(file)).isFile()) throw new Error("Invalid artifact file");
    const staged = join(dirname(file), ".deleted-" + crypto.randomUUID());
    await rename(file, staged);
    return { restore: () => rename(staged, file), discard: () => rm(staged, { force: true }) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
};

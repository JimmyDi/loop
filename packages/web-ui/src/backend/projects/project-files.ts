import { constants } from "node:fs";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { relative, resolve } from "node:path";

import type { ProjectDirectory } from "../../shared/project-files";
import { HttpError } from "../http/errors";

const directoryLimit = 2_000;

const validPart = (part: string): boolean =>
  !!part &&
  part !== "." &&
  part !== ".." &&
  !part.includes("\0") &&
  !part.includes("\\") &&
  (process.platform !== "win32" || !part.includes(":"));

const projectFileTarget = async (root: string, path: string): Promise<string> => {
  const parts = path ? path.split("/") : [];
  if (!parts.every(validPart)) throw new HttpError(400, "invalid_project_path");
  const target = resolve(root, ...parts);
  try {
    // The registered root is canonical. Reject aliases and symlinks anywhere in the path.
    if (
      relative(target, await realpath(target)) !== "" ||
      relative(root, await realpath(root)) !== ""
    )
      throw new Error("Noncanonical project path");
    return target;
  } catch {
    throw new HttpError(404, "project_file_not_found");
  }
};

export const listProjectDirectory = async (
  root: string,
  path: string,
  {
    offset = 0,
    limit = directoryLimit,
    signal,
  }: { offset?: number; limit?: number; signal?: AbortSignal } = {},
): Promise<ProjectDirectory> => {
  const target = await projectFileTarget(root, path);
  try {
    const directory = await readdir(target, { withFileTypes: true });
    const entries: ProjectDirectory["entries"] = [];
    for (const entry of directory) {
      signal?.throwIfAborted();
      if (!validPart(entry.name) || (!entry.isDirectory() && !entry.isFile())) continue;
      entries.push({ name: entry.name, kind: entry.isDirectory() ? "directory" : "file" });
    }
    await projectFileTarget(root, path);
    signal?.throwIfAborted();
    if (Number.isFinite(limit)) {
      entries.sort((a, b) =>
        a.kind !== b.kind
          ? a.kind === "directory"
            ? -1
            : 1
          : a.name.localeCompare(b.name) || (a.name < b.name ? -1 : Number(a.name !== b.name)),
      );
    }
    return {
      entries: entries.slice(offset, offset + limit),
      offset,
      truncated: entries.length > offset + limit,
    };
  } catch {
    signal?.throwIfAborted();
    throw new HttpError(404, "project_file_not_found");
  }
};

export const openProjectFile = async (root: string, path: string) => {
  const target = await projectFileTarget(root, path);
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const before = await stat(target, { bigint: true });
    if (!before.isFile()) throw new Error("Not a regular file");
    file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat({ bigint: true });
    await projectFileTarget(root, path);
    const after = await stat(target, { bigint: true });
    if (
      !info.isFile() ||
      before.dev !== info.dev ||
      before.ino !== info.ino ||
      after.dev !== info.dev ||
      after.ino !== info.ino
    )
      throw new Error("Project file changed");
    return { file, size: info.size };
  } catch {
    await file?.close();
    throw new HttpError(404, "project_file_not_found");
  }
};

import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { acquireDirectoryLock } from "../resources/directory-lock";
import { matchesResource } from "../resources/file-integrity";
import { runtimeFiles, type RuntimeFile } from "./files";

const platform = process.platform + "-" + process.arch;

const location = async (root: string, files: readonly RuntimeFile[], create: boolean) => {
  if (
    !files.length ||
    runtimeFiles(files, platform).length !== files.length ||
    new Set(files.map((file) => file.path)).size !== files.length
  )
    throw new Error("onnx_runtime_files_invalid");
  const key = createHash("sha256")
    .update(JSON.stringify(files.map(({ path, bytes, sha256 }) => [path, bytes, sha256]).sort()))
    .digest("hex");
  let directory = root;
  for (const part of ["runtime", "onnxruntime", platform, key]) {
    directory = join(directory, part);
    if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
    if (!(await lstat(directory)).isDirectory()) throw new Error("onnx_runtime_path_invalid");
  }
  return directory;
};

const verified = async (directory: string, files: readonly RuntimeFile[], hash: boolean) => {
  try {
    if (!(await lstat(directory)).isDirectory()) return false;
    for (const file of files) {
      const path = join(directory, file.path);
      if (!(await lstat(dirname(path))).isDirectory()) return false;
      const stat = await lstat(path);
      if (
        !stat.isFile() ||
        stat.size !== file.bytes ||
        (hash && !(await matchesResource(path, file)))
      )
        return false;
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
};

export const hasOnnxRuntime = async (root: string, files: readonly RuntimeFile[], hash = false) => {
  try {
    return await verified(join(await location(root, files, false), "files"), files, hash);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
};

const lock = async (directory: string, signal: AbortSignal) => {
  for (;;) {
    signal.throwIfAborted();
    try {
      return acquireDirectoryLock(directory);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "resource_lock_busy") throw error;
      await delay(100, undefined, { signal });
    }
  }
};

const materialize = async (from: string, to: string, files: readonly RuntimeFile[]) => {
  for (const file of files) {
    const source = join(from, file.path);
    const target = join(to, file.path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    try {
      await link(source, target);
    } catch (error) {
      if (
        !["EXDEV", "ENOTSUP", "EPERM", "EMLINK", "ENOSYS"].includes(
          (error as NodeJS.ErrnoException).code ?? "",
        )
      )
        throw error;
      await copyFile(source, target, constants.COPYFILE_EXCL);
    }
  }
};

// A consumer stages its own loader layout. The cache owns no feature paths or release URLs.
export const installOnnxRuntime = async (
  root: string,
  files: readonly RuntimeFile[],
  destination: string,
  signal: AbortSignal,
  unpack?: (staging: string) => Promise<void>,
) => {
  const directory = await location(root, files, true);
  const release = await lock(directory, signal);
  const cache = join(directory, "files");
  const staging = join(directory, "staging");
  try {
    if (!(await verified(cache, files, true))) {
      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { mode: 0o700 });
      // Existing installations can seed the cache without a network request.
      if (unpack) await unpack(staging);
      else await materialize(destination, staging, files);
      if (!(await verified(staging, files, true))) throw new Error("onnx_runtime_integrity_failed");
      signal.throwIfAborted();
      await rm(cache, { recursive: true, force: true });
      await rename(staging, cache);
    }
    signal.throwIfAborted();
    if (unpack) await materialize(cache, destination, files);
  } finally {
    try {
      await rm(staging, { recursive: true, force: true });
    } finally {
      release();
    }
  }
};

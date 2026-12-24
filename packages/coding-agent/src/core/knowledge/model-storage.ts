import { lstatSync } from "node:fs";
import { rm, copyFile, rename } from "node:fs/promises";
import { join, resolve } from "node:path";

import { acquireDirectoryLock } from "../resources/directory-lock";
import { matchesResource } from "../resources/file-integrity";
import { installedDirectory, type ModelGroup, type Asset } from "./catalog";

const removing = new Set<string>();

export const removingModels = (directory: string) => removing.has(resolve(directory));

// Keep the lock outside the versioned model tree so removal cannot delete its own lock.
export const lockModelStorage = (agentDir: string) => {
  const root = join(agentDir, "knowledge");
  const directory = join(root, "models");
  const release = acquireDirectoryLock(root);
  try {
    const stat = lstatSync(directory, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error("knowledge_model_path_invalid");
    return { directory, release };
  } catch (error) {
    release();
    throw error;
  }
};

export const removeModels = async (
  agentDir: string,
  stop: () => void,
  group: ModelGroup = "search",
) => {
  const active = resolve(installedDirectory(agentDir, group));
  const ocr = resolve(installedDirectory(agentDir, "ocr"));
  const { directory, release } = lockModelStorage(agentDir);
  removing.add(active);
  removing.add(ocr);
  try {
    stop();
    await rm(group === "ocr" ? join(directory, "ocr") : directory, {
      force: true,
      recursive: true,
      maxRetries: 3,
    });
  } finally {
    removing.delete(active);
    removing.delete(ocr);
    release();
  }
};

// A staged upgrade must leave the active installation usable until both probes pass.
export const reuseAsset = async (stage: string, asset: Asset, roots: string[]) => {
  const target = join(stage, asset.path);
  if (await matchesResource(target, asset)) return true;
  for (const root of roots) {
    const source = join(root, asset.path);
    if (!(await matchesResource(source, asset))) continue;
    await rm(target, { force: true });
    await copyFile(source, target);
    return true;
  }
  return false;
};

export const activateModels = async (root: string, stage: string) => {
  const previous = root + ".previous";
  await rm(previous, { recursive: true, force: true });
  await rename(root, previous).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  try {
    await rename(stage, root);
  } catch (error) {
    await rename(previous, root).catch(() => {});
    throw error;
  }
  await rm(previous, { recursive: true, force: true });
};

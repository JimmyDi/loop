import { lstatSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import { acquireDirectoryLock } from "../resources/directory-lock";
import { installedDirectory } from "./catalog";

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

export const removeModels = async (agentDir: string, stop: () => void) => {
  const active = resolve(installedDirectory(agentDir));
  const { directory, release } = lockModelStorage(agentDir);
  removing.add(active);
  try {
    stop();
    await rm(directory, { force: true, recursive: true, maxRetries: 3 });
  } finally {
    removing.delete(active);
    release();
  }
};

import { acquireDirectoryLock } from "../../resources/directory-lock";

export const acquireResourceLock = (root: string): (() => void) => {
  try {
    return acquireDirectoryLock(root);
  } catch (error) {
    if (error instanceof Error && error.message === "resource_lock_busy")
      throw new Error("voice_resources_busy", { cause: error });
    if (error instanceof Error && error.message === "resource_lock_path_invalid")
      throw new Error("voice_resource_path_invalid", { cause: error });
    throw error;
  }
};

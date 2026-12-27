import { mkdir, readdir, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

// Only unlink the observed owner's unique marker. A replacement lock is always
// published populated, so a racing cleanup cannot rmdir a successor's lock.
const release = async (lock: string, owner?: string) => {
  if (owner) await unlink(join(lock, owner));
  await rmdir(lock);
};

const recover = async (lock: string) => {
  try {
    const entries = await readdir(lock);
    const owner = entries[0];
    if (!owner) return await release(lock);
    const match = /^(\d+)-[0-9a-f-]{36}$/.exec(owner);
    if (!match || entries.length !== 1) return;
    try {
      process.kill(Number(match[1]), 0);
    } catch (error) {
      if (code(error) === "ESRCH") await release(lock, owner);
    }
  } catch (error) {
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(code(error) ?? "")) throw error;
  }
};

export const withSessionWriteLock = async <T>(
  directory: string,
  write: () => Promise<T>,
): Promise<T> => {
  const lock = join(directory, ".write-lock");
  const owner = process.pid + "-" + crypto.randomUUID();
  const staging = lock + "-" + owner;
  const deadline = performance.now() + 2000;
  await mkdir(staging, { mode: 0o700 });
  try {
    await writeFile(join(staging, owner), "", { mode: 0o600 });
    for (;;) {
      try {
        await rename(staging, lock);
        break;
      } catch (error) {
        if (!["ENOTEMPTY", "EEXIST", "EPERM", "EACCES"].includes(code(error) ?? "")) throw error;
        if (performance.now() >= deadline) throw new Error("Session write lock timeout");
        await recover(lock);
        await delay(20);
      }
    }
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  try {
    return await write();
  } finally {
    // Cleanup failure cannot roll back a published commit.
    await release(lock, owner).catch(() => {});
  }
};

import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";

import { withSessionWriteLock } from "./session-write-lock";

test("contenders recover an interrupted release and serialize after a failed write", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".release-test-"));
  try {
    await mkdir(join(root, ".write-lock"));
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const first = withSessionWriteLock(root, async () => {
      entered.resolve();
      await finish.promise;
      throw new Error("Write failed");
    });
    await entered.promise;
    const next = withSessionWriteLock(root, async () => "saved");
    finish.resolve();
    await expect(first).rejects.toThrow("Write failed");
    await expect(next).resolves.toBe("saved");
    expect(await readdir(root)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

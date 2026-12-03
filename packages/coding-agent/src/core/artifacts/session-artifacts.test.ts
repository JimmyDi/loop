import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, test } from "vitest";

import { SessionManager } from "../session-manager";

test("persists named artifact batches with session history and independent favorites", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-artifacts-"));
  const cwd = join(root, "workspace");
  const sessions = join(root, "sessions");
  try {
    await mkdir(cwd);
    const manager = SessionManager.draft(cwd, sessions);
    const path = manager.getSessionFile()!;
    await writeFile(join(cwd, "quiz.mp4"), "first version");
    await writeFile(join(cwd, "quiz.pdf"), "%PDF-synthetic");
    const [video, pdf] = await manager.registerArtifacts(["quiz.mp4", "quiz.pdf"]);
    expect(dirname(video!.path)).toBe(dirname(pdf!.path));
    expect(basename(video!.path)).toBe("quiz.mp4");
    await writeFile(join(cwd, "quiz.mp4"), "second version");
    const [next] = await manager.registerArtifacts(["quiz.mp4"]);
    expect(next!.path).not.toBe(video!.path);
    const messages = [{ role: "user" as const, content: "Build a quiz", timestamp: 1 }];
    await manager.commit(messages);
    await manager.favoriteArtifact(video!.id, true);
    const restored = await SessionManager.open(path);
    const metadata = JSON.parse(await readFile(path, "utf8"));
    expect(metadata.header.artifacts).toHaveLength(3);
    expect(restored.getHeader().artifacts?.[0]?.favoritedAt).toBeTruthy();
    expect(restored.messages).toEqual(messages);
    expect(await readFile((await restored.artifactFile(video!.id))!, "utf8")).toBe("first version");
    expect(await readFile((await restored.artifactFile(next!.id))!, "utf8")).toBe("second version");
    await restored.favoriteArtifact(video!.id, false);
    expect(
      (await SessionManager.open(path)).getHeader().artifacts?.[0]?.favoritedAt,
    ).toBeUndefined();
    if (process.platform !== "win32") {
      await writeFile(join(root, "outside.txt"), "synthetic");
      await symlink(join(root, "outside.txt"), join(cwd, "outside.txt"));
      await expect(manager.registerArtifacts(["outside.txt"])).rejects.toThrow("workspace file");
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

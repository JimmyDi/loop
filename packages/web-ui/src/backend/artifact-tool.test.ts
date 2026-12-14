import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SessionManager } from "@loop/coding-agent";
import { expect, test } from "vitest";

import { createArtifactTool } from "./artifact-tool";

test("registers a batch and deletes by exact ID or unique name through the same tool", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-artifact-tool-"));
  try {
    const cwd = join(root, "workspace");
    await mkdir(cwd);
    const manager = await SessionManager.create(cwd, join(root, "sessions"));
    await writeFile(join(cwd, "quiz.txt"), "Example quiz");
    await writeFile(join(cwd, "answers.txt"), "Example answers");
    const tool = createArtifactTool(manager, join(root, "agent"));
    const call = (args: Record<string, unknown>) =>
      tool.execute(args, new AbortController().signal);
    const deleteArtifact = (artifact: string) => call({ action: "delete", artifact });

    expect(tool.name).toBe("artifact");
    const result = await call({ action: "register", paths: ["quiz.txt", "answers.txt"] });
    await call({ action: "register", paths: ["quiz.txt"] });
    const [first, answers, second] = manager.getHeader().artifacts!;
    expect(dirname(first!.path)).toBe(dirname(answers!.path));
    expect(result).toEqual([
      {
        type: "text",
        text: JSON.stringify([
          { id: first!.id, name: "quiz.txt" },
          { id: answers!.id, name: "answers.txt" },
        ]),
      },
    ]);

    await expect(call({ action: "register", artifact: first!.id })).rejects.toThrow(
      "requires paths",
    );
    await expect(
      call({ action: "delete", paths: ["quiz.txt"], artifact: first!.id }),
    ).rejects.toThrow("accepts no paths");
    await expect(deleteArtifact("quiz.txt")).rejects.toThrow("Multiple artifacts");
    expect(manager.getHeader().artifacts).toEqual([first, answers, second]);
    await deleteArtifact(first!.id);
    expect(manager.getHeader().artifacts).toEqual([answers, second]);
    await deleteArtifact("quiz.txt");
    expect(manager.getHeader().artifacts).toEqual([answers]);
    await expect(readFile(join(cwd, "quiz.txt"), "utf8")).resolves.toBe("Example quiz");
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

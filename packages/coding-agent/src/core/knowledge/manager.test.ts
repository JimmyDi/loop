import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { KnowledgeManager } from "./manager";
import { knowledgeTools } from "./tools";

const setup = async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".test-"));
  const root = join(dir, "workspace");
  const docs = join(root, "docs");
  await mkdir(docs, { recursive: true });
  const file = join(docs, "guide.md");
  await writeFile(file, "# Guide\n项目会话恢复机制");
  vi.stubEnv("LOOP_EMBEDDING_URL", undefined);
  return { dir, root, docs, file, manager: new KnowledgeManager(root, dir) };
};

test("project knowledge survives reopens, respects live scope and refreshes atomically", async () => {
  const { dir, root, file, manager } = await setup();
  try {
    expect(knowledgeTools(manager)).toEqual([]);
    await expect(manager.add("../")).rejects.toThrow();
    const storage = join(root, "state");
    await mkdir(storage);
    await writeFile(join(storage, "config.json"), "{}");
    await expect(new KnowledgeManager(root, storage).add("state")).rejects.toThrow();
    await symlink(dir, join(root, "link"), "junction");
    await expect(manager.add("link")).rejects.toThrow();
    const id = await manager.add("docs");
    expect(new KnowledgeManager(dir, dir).list()).toEqual([]);
    const reopened = new KnowledgeManager(root, dir);
    const [search, read] = knowledgeTools(reopened);
    const signal = new AbortController().signal;
    const result = await search!.execute({ query: "恢复" }, signal);
    expect(JSON.stringify(result)).toContain("guide.md");
    const passage = Number((await manager.search("恢复"))[0]?.id);
    expect(reopened.read(passage)).toMatchObject({ path: "docs/guide.md", line: 1, last: 2 });
    await manager.refresh(id);
    expect(reopened.read(passage)).toBeDefined();
    manager.setEnabled(id, false);
    await expect(read!.execute({ id: passage }, signal)).rejects.toThrow();
    expect(await manager.search("恢复")).toEqual([]);
    manager.setEnabled(id, true);
    await writeFile(file, "\0");
    await expect(manager.refresh(id)).rejects.toThrow();
    expect(reopened.read(passage)).toBeDefined();
    await writeFile(file, "Replacement");
    await manager.refresh(id);
    expect(reopened.read(passage)).toBeUndefined();
    expect(await manager.search("恢复")).toEqual([]);
    expect(await manager.search("replacement")).toHaveLength(1);
    await rm(file);
    await manager.refresh(id);
    expect(manager.list()[0]?.files).toBe(0);
    manager.remove(id);
    expect(manager.list()).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
});

test("OpenAI compatible embeddings add semantic results and skip unchanged files", async () => {
  const { dir, manager, file } = await setup();
  try {
    vi.stubEnv("LOOP_EMBEDDING_URL", "https://example.invalid/embeddings");
    vi.stubEnv("LOOP_EMBEDDING_MODEL", "test");
    const request = vi.fn(async () => Response.json({ data: [{ index: 0, embedding: [1, 0] }] }));
    vi.stubGlobal("fetch", request);
    const id = await manager.add("docs/guide.md");
    await manager.refresh(id);
    expect(request).toHaveBeenCalledTimes(1);
    expect(await manager.search("unrelated")).toHaveLength(1);
    await writeFile(file, "revision");
    request.mockResolvedValueOnce(Response.json({ data: [] }));
    await expect(manager.refresh(id)).rejects.toThrow();
    vi.stubEnv("LOOP_EMBEDDING_URL", undefined);
    expect(await manager.search("恢复")).toHaveLength(1);
    expect(await manager.search("unrelated")).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});

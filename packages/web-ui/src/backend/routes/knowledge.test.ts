import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { KnowledgeManager } from "@loop/coding-agent";
import { createLoopBridge } from "../loop";
import { ProjectStore } from "../projects/project-store";
import { SessionRegistry } from "../session-registry";
import { createRouter } from "../router";
import { createBusinessRouter } from "../business-router";

test("local project routes index files into the session data directory", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".test-"));
  vi.stubEnv("LOOP_EMBEDDING_URL", undefined);
  try {
    const projects = new ProjectStore(join(root, "projects.json"));
    const project = await projects.add(root);
    await writeFile(join(root, "test.md"), "Knowledge example");
    const data = join(root, "data");
    const registry = new SessionRegistry(projects, createLoopBridge(data));
    const route = createRouter(registry);
    const url = "http://localhost/api/workspaces/" + project.id + "/knowledge";
    const post = async (body: unknown) =>
      route(
        new Request(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    expect((await route(new Request(url))).status).toBe(200);
    const response = await post({ action: "add", source: "test.md" });
    expect(response.status).toBe(200);
    const { bases } = await response.json();
    const manager = new KnowledgeManager(root, data);
    expect(await manager.search("example")).toHaveLength(1);
    await post({ action: "disable", id: bases[0].id });
    expect(await manager.search("example")).toEqual([]);
    await post({ action: "remove", id: bases[0].id });
    expect(manager.list()).toEqual([]);
    await expect(
      createBusinessRouter(registry)(new Request(url), { remote: true, principal: "remote" }),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

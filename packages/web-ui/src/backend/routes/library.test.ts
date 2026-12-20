import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createLoopBridge } from "../loop";
import { ProjectStore } from "../projects/project-store";
import { SessionRegistry } from "../session-registry";
import { createBusinessRouter } from "../business-router";

test("library needs no project and rejects remote access to metadata and content", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const registry = new SessionRegistry(
      new ProjectStore(join(root, "projects.json")),
      createLoopBridge(root),
    );
    const route = createBusinessRouter(registry);
    const call = (body?: unknown, remote = false) =>
      route(
        new Request(
          "http://localhost/api/knowledge",
          body
            ? {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              }
            : {},
        ),
        { remote, principal: "test" },
      );
    const { id } = await (await call({ action: "create", name: "Test", text: "content" })).json();
    expect(await (await call()).json()).toEqual([expect.objectContaining({ id, name: "Test" })]);
    await expect(call(undefined, true)).rejects.toMatchObject({ status: 403 });
    await expect(call({ action: "open", id }, true)).rejects.toMatchObject({ status: 403 });
    await call({ action: "rename", id, name: "Example" });
    expect(await (await call({ action: "open", id })).json()).toEqual({
      name: "Example",
      text: "content",
    });
    await call({ action: "forget", ids: [id] });
    expect((await (await call()).json())[0].viewed).toBeNull();
    await call({ action: "remove", ids: [id] });
    await expect(call({ action: "open", id })).rejects.toMatchObject({ status: 404 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

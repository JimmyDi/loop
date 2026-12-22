import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { KnowledgeLibrary, KnowledgeManager } from "@loop/coding-agent";
import { ProviderSettings } from "../providers/provider-settings";
import { DatabaseSync } from "node:sqlite";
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
    const snapshot = await (await call()).json();
    expect(snapshot).toEqual({
      documents: [expect.objectContaining({ id, name: "Test" })],
      limits: KnowledgeLibrary.limits,
      models: expect.objectContaining({ installed: false, phase: "idle" }),
    });
    const search = (q: string) =>
      route(new Request("http://localhost/api/knowledge?" + new URLSearchParams({ q })));
    expect(await (await search("esT")).json()).toEqual(snapshot);
    expect(await (await search("content")).json()).toEqual({ ...snapshot, documents: [] });
    await expect(call(undefined, true)).rejects.toMatchObject({ status: 403 });
    await expect(call({ action: "open", id }, true)).rejects.toMatchObject({ status: 403 });
    await expect(call({ action: "installModels" }, true)).rejects.toMatchObject({ status: 403 });
    await call({ action: "rename", id, name: "Example" });
    expect(await (await call({ action: "open", id })).json()).toEqual({
      name: "Example",
      text: "content",
    });
    await call({ action: "forget", ids: [id] });
    expect((await (await call()).json()).documents[0].viewed).toBeNull();
    await call({ action: "remove", ids: [id] });
    await expect(call({ action: "open", id })).rejects.toMatchObject({ status: 404 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("only local clients can link selected library documents to valid tasks and move draft sources", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  const data = join(root, "data");
  const library = new KnowledgeLibrary(data);
  const settings = new ProviderSettings(join(root, "provider.json"));
  const projects = new ProjectStore(join(root, "projects.json"));
  const make = () => new SessionRegistry(projects, createLoopBridge(data, settings));
  let registry = make();
  try {
    await settings.upsert(
      {
        id: "example",
        kind: "custom",
        name: "Example",
        api: "openai-completions",
        baseUrl: "https://example.invalid/v1",
        authentication: "none",
        models: [{ id: "example" }],
      },
      true,
    );
    const project = await projects.add(root);
    const from = (await registry.create(null)).session.sessionId;
    const target = await registry.create(project.id);
    const session = target.session.sessionId;
    const id = library.add("guide.md", "Example policy");
    const call = async (task: string, body?: unknown, remote = false) => {
      const request = new Request(
        "http://localhost/api/sessions/" + task + "/knowledge",
        body
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {},
      );
      const response = await createBusinessRouter(registry)(request, { remote, principal: "test" });
      return response.json();
    };
    const add = { action: "add", ids: [id] };
    await expect(call(from, add, true)).rejects.toMatchObject({ status: 403 });
    await expect(call(session, undefined, true)).rejects.toMatchObject({ status: 403 });
    await expect(call("missing", add)).rejects.toMatchObject({ status: 404 });
    await expect(call(from, { action: "add", ids: [] })).rejects.toMatchObject({ status: 400 });
    await expect(call(from, add)).rejects.toMatchObject({ status: 409 });
    const restoreGrant = (task: string) => {
      const db = new DatabaseSync(join(data, "knowledge", "library.db"));
      try {
        db.prepare("INSERT INTO library_sources(session,document) VALUES(?,?)").run(task, id);
      } finally {
        db.close();
      }
    };
    restoreGrant(from);
    const sources = [{ id, name: "guide.md", ready: false }];
    expect(await call(from)).toEqual(sources);
    expect(await call(session)).toEqual([]);
    expect(await call(session, { action: "move", from })).toEqual(sources);
    expect(await call(from)).toEqual([]);
    expect(await call(session, { action: "remove", ids: [id] })).toEqual([]);
    restoreGrant(session);
    await target.session.sessionManager.commit([
      { role: "user", content: "Example", timestamp: 1 },
    ]);
    await registry.close();
    registry = make();
    expect(await call(session)).toEqual(sources);
    await expect(new KnowledgeManager(session, data).search("policy")).rejects.toThrow(
      "models unavailable",
    );
    await registry.archive(project.id, [session], "delete-session");
    expect(library.sources(session)).toEqual([]);
    expect(library.list()).toHaveLength(1);
  } finally {
    await registry.close();
    await rm(root, { recursive: true, force: true });
  }
});

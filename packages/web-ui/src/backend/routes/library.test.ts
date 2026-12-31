import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { errorResponse } from "../http/errors";
import { KnowledgeLibrary, KnowledgeManager, KnowledgeResources } from "@loop/coding-agent";
import { ProviderSettings } from "../providers/provider-settings";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { queuedContent } from "../../shared/queued-content";
import { createLoopBridge } from "../loop";
import { ProjectStore } from "../projects/project-store";
import { SessionRegistry } from "../session-registry";
import { createBusinessRouter } from "../business-router";

test("library needs no project and rejects remote access to metadata and content", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  const registry = new SessionRegistry(
    new ProjectStore(join(root, "projects.json")),
    createLoopBridge(root),
  );
  const route = createBusinessRouter(registry);
  try {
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
    const create = { action: "create", name: "Test", text: "content" };
    const required = { status: 409, code: "knowledge_models_required" };
    const upload = (name: string, size?: number, remote = false) =>
      route(
        new Request("http://localhost/api/knowledge/upload?name=" + name, {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            ...(size ? { "Content-Length": String(size) } : {}),
          },
          body: "Example text",
        }),
        { remote, principal: "test" },
      );
    await expect(upload("guide.pdf")).rejects.toMatchObject(required);
    await expect(upload("guide.pdf", undefined, true)).rejects.toMatchObject({ status: 403 });
    await expect(call(create)).rejects.toMatchObject(required);
    await expect(call({ action: "word", name: "Test.docx", data: "YQ==" })).rejects.toMatchObject(
      required,
    );
    expect((await (await call()).json()).total).toBe(0);
    const history = await (await route(new Request("http://localhost/api/diagnostics"))).json();
    expect(history).toContainEqual(
      expect.objectContaining({
        type: "docx",
        stage: "validation",
        code: "knowledge_models_required",
      }),
    );
    const statusCheck = vi.spyOn(KnowledgeResources.prototype, "status");
    let id: string;
    try {
      const ready = { ...new KnowledgeResources(root).status(), installed: true };
      for (const phase of ["installing", "paused", "error"] as const) {
        statusCheck.mockReturnValueOnce({ ...ready, phase });
        await expect(call(create)).rejects.toMatchObject(required);
      }
      statusCheck.mockReturnValueOnce(ready);
      await expect(upload("guide.pdf", 1024 ** 3 + 1)).rejects.toMatchObject({ status: 413 });
      statusCheck.mockReturnValueOnce(ready);
      await expect(upload("bad.xls")).rejects.toMatchObject({ status: 400 });
      statusCheck.mockReturnValueOnce(ready);
      const imported = await (await upload("guide.md")).json();
      const library = new KnowledgeLibrary(root);
      expect(library.open(imported.id)?.text).toBe("Example text");
      const batchUrl = "http://localhost/api/knowledge/upload?batch=";
      statusCheck.mockReturnValueOnce(ready);
      const start = await route(new Request(batchUrl + "start", { method: "POST" }));
      const { batch } = await start.json();
      statusCheck.mockReturnValueOnce(ready);
      const duplicate = await (await upload("guide.md&batch=" + batch)).json();
      expect(library.open(duplicate.id)?.text).toBe("Example text");
      await route(new Request(batchUrl + batch, { method: "DELETE" }));
      expect(library.open(duplicate.id)).toBeUndefined();
      expect(library.open(imported.id)?.text).toBe("Example text");
      library.remove([imported.id]);
      statusCheck.mockReturnValueOnce(ready);
      id = (await (await call(create)).json()).id;
    } finally {
      statusCheck.mockRestore();
    }
    const snapshot = await (await call()).json();
    const models = (remote: boolean, method = "GET") =>
      route(new Request("http://localhost/api/knowledge/models", { method }), {
        remote,
        principal: "test",
      });
    expect(await (await models(false)).json()).toEqual(snapshot.models);
    const ocrStatus = await (
      await route(new Request("http://localhost/api/knowledge/models?group=ocr"))
    ).json();
    expect(ocrStatus).toMatchObject({
      installed: false,
      components: [{ role: "detection" }, { role: "recognition" }],
    });
    await expect(call({ action: "installModels", group: "ocr" }, true)).rejects.toMatchObject({
      status: 403,
    });
    await expect(call({ action: "uninstallModels", group: "unknown" })).rejects.toMatchObject({
      status: 400,
    });
    await expect(models(true)).rejects.toMatchObject({ status: 403 });
    await expect(models(false, "POST")).rejects.toMatchObject({ status: 405 });
    expect(snapshot).toEqual({
      total: 1,
      pageSize: 50,
      documents: [expect.objectContaining({ id, name: "Test" })],
      limits: KnowledgeLibrary.limits,
      models: expect.objectContaining({ installed: false, phase: "idle" }),
    });
    const search = (q: string) =>
      route(new Request("http://localhost/api/knowledge?" + new URLSearchParams({ q })));
    expect(await (await search("esT")).json()).toEqual(snapshot);
    await expect((await search("content")).json()).resolves.toEqual({
      ...snapshot,
      documents: [],
      total: 0,
    });
    await expect(call(undefined, true)).rejects.toMatchObject({ status: 403 });
    await expect(call({ action: "open", id }, true)).rejects.toMatchObject({ status: 403 });
    await expect(call({ action: "installModels" }, true)).rejects.toMatchObject({ status: 403 });
    const uninstall = { action: "uninstallModels" };
    const directory = join(root, "knowledge", "models");
    await mkdir(directory);
    await writeFile(join(directory, "old"), "test");
    await mkdir(join(directory, "ocr"));
    expect(await (await call({ ...uninstall, group: "ocr" })).json()).toEqual(ocrStatus);
    await expect(stat(join(directory, "ocr"))).rejects.toMatchObject({ code: "ENOENT" });
    expect((await stat(join(directory, "old"))).isFile()).toBe(true);
    await expect(call(uninstall, true)).rejects.toMatchObject({ status: 403 });
    const removal = vi.spyOn(KnowledgeResources.prototype, "uninstall");
    try {
      removal.mockRejectedValueOnce(new Error("resource_lock_busy"));
      await expect(call(uninstall)).rejects.toMatchObject({
        status: 409,
        code: "knowledge_install_busy",
      });
      removal.mockRejectedValueOnce(new Error("denied"));
      await expect(call(uninstall)).rejects.toMatchObject({
        status: 500,
        code: "knowledge_uninstall_failed",
      });
    } finally {
      removal.mockRestore();
    }
    expect((await stat(directory)).isDirectory()).toBe(true);
    expect(await (await call(uninstall)).json()).toEqual(snapshot.models);
    await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(call(create)).rejects.toMatchObject(required);
    const status = { action: "indexStatus", ids: [id] };
    await expect(call(status, true)).rejects.toMatchObject({ status: 403 });
    await expect(call({ ...status, ids: [] })).rejects.toMatchObject({ status: 400 });
    expect(await (await call(status)).json()).toEqual([{ id, ready: false }]);
    const page = (params: string) => route(new Request("http://localhost/api/knowledge?" + params));
    for (const params of ["cursor=no", "limit=-1", "limit=1.5", "order=random"]) {
      await expect(page(params)).rejects.toMatchObject({ status: 400 });
    }
    const other = new KnowledgeLibrary(root).add("Test 2", "another");
    const params = "order=asc&limit=1&q=test";
    const first = await (await page(params)).json();
    expect(first).toMatchObject({ total: 2, pageSize: 1, documents: [{ id }] });
    const last = await (await page(params + "&cursor=" + first.nextCursor)).json();
    expect(last.documents).toMatchObject([{ id: other }]);
    expect(last.nextCursor).toBeUndefined();
    const db = new DatabaseSync(join(root, "knowledge", "library.db"));
    try {
      db.prepare(
        "INSERT INTO indexes(document,model,done,total,failed) VALUES(?, 'test', 0, 1, 1)",
      ).run(other);
    } finally {
      db.close();
    }
    const filtered = await (await page(params)).json();
    expect(filtered).toMatchObject({ total: 1, documents: [{ id }] });
    expect(filtered.nextCursor).toBeUndefined();
    expect(new KnowledgeLibrary(root).open(other)?.text).toBe("another");
    await call({ action: "remove", ids: [other] });
    await call({ action: "rename", id, name: "Example" });
    expect(await (await call({ action: "open", id })).json()).toEqual({
      name: "Example",
      text: "content",
    });
    expect((await (await call()).json()).documents).toEqual([
      { id, name: "Example", size: 7, created: snapshot.documents[0].created, ready: false },
    ]);
    await call({ action: "remove", ids: [id] });
    await expect(call({ action: "open", id })).rejects.toMatchObject({ status: 404 });
  } finally {
    await route.closeVoiceRoutes();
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
  let route = createBusinessRouter(registry);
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
      const response = await route(request, { remote, principal: "test" });
      return response.json();
    };
    const add = { action: "add", ids: [id] };
    await expect(call(from, add, true)).rejects.toMatchObject({ status: 403 });
    await expect(call(session, undefined, true)).rejects.toMatchObject({ status: 403 });
    await expect(call("missing", add)).rejects.toMatchObject({ status: 404 });
    await expect(call(from, { action: "add", ids: [] })).rejects.toMatchObject({ status: 400 });
    await expect(call(from, add)).rejects.toMatchObject({ status: 409 });
    const status = new KnowledgeResources(data).status();
    const check = vi
      .spyOn(KnowledgeResources.prototype, "status")
      .mockReturnValueOnce({ ...status, installed: true, phase: "idle" });
    try {
      await expect(call(from, add)).rejects.toMatchObject({
        status: 409,
        code: "knowledge_not_ready",
      });
      expect(await call(from)).toEqual([]);
    } finally {
      check.mockRestore();
    }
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
    await expect(call(from, { action: "page", id, page: 0 })).rejects.toMatchObject({
      status: 400,
    });
    await expect(call(from, { action: "page", id, page: 1 })).rejects.toMatchObject({
      status: 404,
    });
    await expect(call(session, { action: "page", id, page: 1 })).rejects.toMatchObject({
      status: 404,
    });
    const open = { action: "open", id };
    expect(await call(from, open)).toEqual({ kind: "text", text: "Example policy" });
    await expect(call(session, open)).rejects.toMatchObject({ status: 404 });
    await expect(call(from, open, true)).rejects.toMatchObject({ status: 403 });
    expect(await call(session)).toEqual([]);
    expect(await call(session, { action: "move", from })).toEqual(sources);
    expect(await call(from)).toEqual([]);
    expect(await call(session, { action: "remove", ids: [id] })).toEqual([]);
    restoreGrant(session);
    const send = (remote: boolean) =>
      route(
        new Request("http://localhost/api/sessions/" + session + "/prompt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestId: "example",
            text: "Example",
            knowledgeSourceIds: [id, id, "unknown"],
          }),
        }),
        { remote, principal: "test" },
      );
    const prompt = vi.spyOn(target.session, "prompt").mockRejectedValueOnce(new Error("offline"));
    await expect(send(true)).rejects.toMatchObject({ status: 403 });
    expect((await send(false)).status).toBe(202);
    await target.waitForCompletion();
    const content = prompt.mock.calls[0]![0];
    expect(content).toEqual([
      { type: "text", text: "Example", knowledgeSources: [{ id, name: "guide.md" }] },
    ]);
    await target.session.sessionManager.commit([{ role: "user", content, timestamp: 1 }]);
    await route.closeVoiceRoutes();
    await registry.close();
    registry = make();
    route = createBusinessRouter(registry);
    expect(await call(session)).toEqual(sources);
    const saved = (await registry.get(session)).session.state.messages[0];
    if (saved?.role !== "user") throw new Error("Expected saved user message");
    expect(queuedContent(saved.content).sources).toEqual([{ id, name: "guide.md" }]);
    await expect(new KnowledgeManager(session, data).search("policy")).rejects.toThrow(
      "models unavailable",
    );
    await registry.archive(project.id, [session], "delete-session");
    expect(library.sources(session)).toEqual([]);
    expect(library.list()).toHaveLength(1);
  } finally {
    await route.closeVoiceRoutes();
    await registry.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("correlates concurrent uploads with local diagnostics before parsing", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  const route = createBusinessRouter(
    new SessionRegistry(new ProjectStore(join(root, "projects.json")), createLoopBridge(root)),
  );
  const status = vi.spyOn(KnowledgeResources.prototype, "status").mockReturnValue({
    installed: true,
    phase: "idle",
    components: [],
    progress: undefined,
    error: undefined,
  });
  try {
    const base = "http://localhost/api/";
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    await Promise.all(
      ids.map(async (id, i) => {
        const result = route(
          new Request(base + "knowledge/upload?name=private-marker.txt", {
            method: "POST",
            headers: { "x-loop-trace": id, "content-type": "application/octet-stream" },
            body: i ? new Uint8Array([255]) : "private-marker",
          }),
        );
        if (i) await expect(result).rejects.toMatchObject({ code: "invalid_document" });
        else await result;
      }),
    );
    const records = await (await route(new Request(base + "diagnostics"))).json();
    expect(records).toHaveLength(2);
    expect(JSON.stringify(records)).not.toContain("private-marker");
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ traceId: ids[0], result: "success" }),
        expect.objectContaining({ traceId: ids[1], stage: "parse", result: "failed" }),
      ]),
    );
    await expect(
      route(new Request(base + "diagnostics"), { principal: "test", remote: true }),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    status.mockRestore();
    await route.closeVoiceRoutes();
    await rm(root, { recursive: true, force: true });
  }
});

test("mixed attempts use actual traces without writable history", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  await writeFile(join(root, "diagnostics"), "blocked");
  const route = createBusinessRouter(
    new SessionRegistry(new ProjectStore(join(root, "projects.json")), createLoopBridge(root)),
  );
  const status = vi.spyOn(KnowledgeResources.prototype, "status").mockReturnValue({
    installed: true,
    phase: "idle",
    components: [],
    progress: undefined,
    error: undefined,
  });
  try {
    const base = "http://localhost/api/";
    const requested = crypto.randomUUID();
    const upload = async (name: string, body: BodyInit) =>
      (
        await route(
          new Request(base + "knowledge/upload?name=" + name, {
            method: "POST",
            headers: { "x-loop-trace": requested, "content-type": "application/octet-stream" },
            body,
          }),
        ).catch(errorResponse)
      ).json();
    const first = await upload("a.TXT", "a");
    const middle = await upload("b.txt", new Uint8Array([255]));
    const last = await upload("c.TS", "c");
    expect(middle.diagnostic).toMatchObject({
      stage: "parse",
      code: "ERR_ENCODING_INVALID_ENCODED_DATA",
      causes: ["ERR_ENCODING_INVALID_ENCODED_DATA"],
      environment: { node: expect.any(String) },
      type: "txt",
    });
    const rows = await (await route(new Request(base + "diagnostics?revision=1"))).json();
    expect(middle.diagnostic.revision).toEqual(expect.any(String));
    expect(rows).toContainEqual(middle.diagnostic);
    expect(
      new Set([first.attempt.traceId, middle.diagnostic.traceId, last.attempt.traceId]).size,
    ).toBe(3);
    for (const [item, type] of [
      [first, "txt"],
      [last, "ts"],
    ])
      expect(rows).toContainEqual(
        expect.objectContaining({ traceId: item.attempt.traceId, result: "success", type }),
      );
  } finally {
    status.mockRestore();
    await route.closeVoiceRoutes();
    await rm(root, { recursive: true, force: true });
  }
});

import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createReadTool, SessionManager } from "@loop/coding-agent";
import { expect, test, vi } from "vitest";

import { attachmentHref } from "../../shared/artifacts";
import type { ArtifactRef } from "../../shared/artifacts";
import { MAX_UPLOAD_BYTES, uploadHref } from "../../shared/attachment-uploads";
import { promptContent } from "../../shared/prompt-images";
import { queuedContent } from "../../shared/queued-content";
import { createBusinessRouter } from "../business-router";
import { localContext } from "../http/business-context";
import { errorResponse } from "../http/errors";
import { createHttpServer, listen } from "../http/node-server";
import type { SessionController } from "../session-controller";
import type { SessionRegistry } from "../session-registry";

const zip = Buffer.from(
  "UEsDBBQAAAAAAAAAIQBuP7RfEAAAABAAAAAKAAAAUkVBRE1FLnR4dEV4YW1wbGUgZG9jdW1lbnRQSwECFAMUAAAAAAAAACEAbj+0XxAAAAAQAAAACgAAAAAAAAAAAAAAgAEAAAAAUkVBRE1FLnR4dFBLBQYAAAAAAQABADgAAAA4AAAAAAA=",
  "base64",
);

test("uploads a ZIP through HTTP, copies it into the receiving chat and restores its reference", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-upload-http-"));
  const cwd = join(root, "workspace");
  await mkdir(cwd);
  const source = SessionManager.draft(cwd, join(root, "source"));
  const target = SessionManager.draft(cwd, join(root, "target"));
  const controllers = new Map<string, SessionController>();
  const sources = [{ id: "guide", name: "guide.md" }];
  const editQueued = vi.fn();
  const controller = (manager: SessionManager) =>
    ({
      session: {
        sessionId: manager.getSessionId(),
        sessionManager: manager,
        editQueued,
        state: {
          queue: [
            { id: "queued", content: promptContent("original", [], [], undefined, [], sources) },
          ],
        },
      },
      workspaceId: null,
      snapshot: { state: { messages: manager.messages } },
      prepareSkills: async () => {},
      prompt: vi.fn<SessionController["prompt"]>(() => "run"),
    }) as unknown as SessionController;
  controllers.set(source.getSessionId(), controller(source));
  const receiving = controller(target);
  controllers.set(target.getSessionId(), receiving);
  const registry = {
    get: async (id: string) => controllers.get(id)!,
    assertAvailable: () => {},
    withProject: async (_id: string | null, operation: () => Promise<unknown>) => operation(),
    loop: {},
  } as unknown as SessionRegistry;
  const route = createBusinessRouter(registry);
  const server = createHttpServer((request) => route(request).catch(errorResponse));
  const base = await listen(server, 0);
  const call = (path: string, init?: RequestInit) => fetch(new URL(path, base), init);
  const json = (body: object): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const uploadPath =
    uploadHref(source.getSessionId()) + "?name=" + encodeURIComponent("hello world.zip");
  try {
    const response = await call(uploadPath, { method: "POST", body: Uint8Array.from(zip) });
    expect(response.status).toBe(201);
    const ref = (await response.json()) as ArtifactRef;
    expect(ref).toMatchObject({
      name: "hello world.zip",
      uploaded: true,
      sessionId: source.getSessionId(),
    });
    const draftDownload = await call(uploadHref(ref.sessionId, ref.artifactId));
    expect(Buffer.from(await draftDownload.arrayBuffer())).toEqual(zip);
    const remote = await route(
      new Request(new URL(uploadPath, base), { method: "POST", body: "data" }),
      {
        ...localContext,
        remote: true,
      },
    );
    expect(remote.status).toBe(404);
    expect(
      (
        await call(uploadHref(ref.sessionId) + "?name=example.pdf", {
          method: "POST",
          body: "data",
        })
      ).status,
    ).toBe(400);
    const large = new Request(new URL(uploadPath, base), {
      method: "POST",
      body: "data",
      headers: { "Content-Length": String(MAX_UPLOAD_BYTES + 1) },
    });
    await expect(route(large)).rejects.toMatchObject({ status: 413 });

    const targetUrl = "/api/sessions/" + target.getSessionId();
    const prompt = await call(
      targetUrl + "/prompt",
      json({ requestId: "fixture", text: "", artifacts: [ref] }),
    );
    expect(prompt.status).toBe(202);
    const attachments = vi.mocked(receiving.prompt).mock.calls[0]?.[7];
    const attached = attachments?.[0];
    expect(attached).toMatchObject({ ...ref, sessionId: target.getSessionId() });
    expect(relative(await realpath(dirname(target.getSessionFile()!)), attached!.path)).toBe(
      join("attachments", target.getSessionId(), ref.artifactId, ref.name),
    );
    expect(target.getHeader().artifacts ?? []).toEqual([]);
    const edited = await call(
      targetUrl + "/queue",
      json({ id: "queued", action: "edit", text: "edited", artifacts: [attached] }),
    );
    expect(edited.status).toBe(200);
    expect(queuedContent(editQueued.mock.calls[0]?.[1]).sources).toEqual(sources);
    expect(queuedContent(editQueued.mock.calls[0]?.[1]).artifacts).toEqual(attachments);

    await target.commit([
      { role: "user", timestamp: 1, content: promptContent("", [], [], undefined, attachments) },
    ]);
    await source.discardDraftUploads();
    expect(
      await source.findArtifactAttachment(source.getSessionId(), ref.artifactId),
    ).toBeUndefined();
    const restored = await SessionManager.open(target.getSessionFile()!);
    controllers.set(target.getSessionId(), controller(restored));
    expect(restored.getHeader().artifacts ?? []).toEqual([]);
    const download = await call(attachmentHref(target.getSessionId(), attached!));
    expect(download.headers.get("content-disposition")).toContain("hello%20world.zip");
    expect(Buffer.from(await download.arrayBuffer())).toEqual(zip);
    await expect(
      createReadTool(cwd).execute(
        { path: attached!.path, entry: "README.txt" },
        new AbortController().signal,
      ),
    ).resolves.toEqual([{ type: "text", text: "Example document" }]);
  } finally {
    const closed = once(server, "close");
    server.close();
    await closed;
    await rm(root, { force: true, recursive: true });
  }
});

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SessionManager } from "@loop/coding-agent";
import { expect, test, vi } from "vitest";

import { artifactHref, attachmentHref } from "../../shared/artifacts";
import { promptContent } from "../../shared/prompt-images";
import { copyArtifactAttachments } from "../artifact-attachments";
import { localContext } from "../http/business-context";
import type { SessionController } from "../session-controller";
import type { SessionRegistry } from "../session-registry";
import { artifactRoutes } from "./artifacts";

test("deletes a saved artifact while preserving the original and sent attachment", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-artifact-http-"));
  try {
    const cwd = join(root, "workspace");
    await mkdir(cwd);
    const source = await SessionManager.create(cwd, join(root, "source"));
    const target = SessionManager.draft(cwd, join(root, "target"));
    const controllers = new Map<string, SessionController>();
    const controller = (manager: SessionManager) =>
      ({
        session: { sessionManager: manager },
        workspaceId: null,
        snapshot: { state: { messages: manager.messages } },
      }) as unknown as SessionController;
    controllers.set(source.getSessionId(), controller(source));
    controllers.set(target.getSessionId(), controller(target));
    const publish = vi.fn();
    const registry = {
      get: async (id: string) => controllers.get(id)!,
      withProject: async (_id: string | null, operation: () => Promise<unknown>) => operation(),
      events: { publish },
    } as unknown as SessionRegistry;
    const route = artifactRoutes(registry);
    const call = (path: string, method = "GET", body?: unknown, range?: string) => {
      const url = new URL(path, "http://localhost");
      return route(
        new Request(url, {
          method,
          body: body === undefined ? undefined : JSON.stringify(body),
          headers: {
            ...(range ? { Range: range } : {}),
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
        }),
        url,
      );
    };
    const original = join(cwd, "quiz.mp4");
    await writeFile(original, "synthetic media");
    await writeFile(join(cwd, "answers.txt"), "synthetic answers");
    const [artifact, sibling] = await source.registerArtifacts(["quiz.mp4", "answers.txt"]);
    const ref = {
      sessionId: source.getSessionId(),
      artifactId: artifact!.id,
      name: artifact!.name,
    };
    const preview = (await call(artifactHref(ref) + "?preview=1", "GET", undefined, "bytes=0-8"))!;
    expect(preview.status).toBe(206);
    expect(preview.headers.get("content-type")).toBe("video/mp4");
    expect(await preview.text()).toBe("synthetic");
    const favorite = (await call(artifactHref(ref), "PUT", { favorite: true }))!;
    expect(await favorite.json()).toHaveProperty("favoritedAt");
    const copied = await copyArtifactAttachments(registry, controller(target), [ref, ref]);
    expect(copied).toHaveLength(1);
    const user = {
      role: "user" as const,
      content: promptContent("", [], [], undefined, copied),
      timestamp: 1,
    };
    await target.commit([user]);
    controllers.set(
      target.getSessionId(),
      controller(await SessionManager.open(target.getSessionFile()!)),
    );
    const stored = join(dirname(source.getSessionFile()!), artifact!.path);
    const removed = (await call(artifactHref(ref), "DELETE"))!;
    expect(removed.status).toBe(204);
    expect(publish).toHaveBeenCalledWith({ type: "sessions.changed", workspaceId: null });
    const reopened = await SessionManager.open(source.getSessionFile()!);
    expect(reopened.getHeader().artifacts).toEqual([sibling]);
    await expect(readFile(stored)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(original, "utf8")).resolves.toBe("synthetic media");
    await expect(call(artifactHref(ref) + "?preview=1")).rejects.toMatchObject({ status: 404 });
    const attached = (await call(attachmentHref(target.getSessionId(), ref)))!;
    expect(attached.headers.get("content-disposition")).toContain("quiz.mp4");
    expect(await attached.text()).toBe("synthetic media");
    const url = new URL(attachmentHref(target.getSessionId(), ref), "http://localhost");
    expect(await route(new Request(url), url, { ...localContext, remote: true })).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

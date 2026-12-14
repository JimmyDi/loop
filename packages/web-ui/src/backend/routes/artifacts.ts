import type { ArtifactGroup, SessionArtifactEntry } from "../../shared/artifacts";
import { attachmentFile } from "../artifact-attachments";
import { queuedContent } from "../../shared/queued-content";
import { HttpError } from "../http/errors";
import { readBody } from "../http/input";
import type { SessionRegistry } from "../session-registry";
import { localContext } from "../http/business-context";
import { streamSessionFile } from "./session-files";
import { revealSession } from "./session-reveal";
import { downloadArtifactArchive, openArtifactFile } from "./artifact-download";

export const artifactRoutes =
  (registry: SessionRegistry) =>
  async (request: Request, url: URL, context = localContext): Promise<Response | undefined> => {
    if (context.remote) return;
    if (url.pathname === "/api/artifacts" && request.method === "GET") {
      const list = registry.loop.artifacts;
      if (!list) return Response.json([]);
      const projects = (await registry.projects.list()).filter(
        (project) => project.accessible !== false,
      );
      const standalone = await registry.loop.standaloneProject?.();
      if (standalone) projects.push({ ...standalone, accessible: true });
      const groups: ArtifactGroup[] = (await Promise.all(projects.map(list))).flat();
      return Response.json(groups);
    }
    const sessionArtifacts = /^\/api\/sessions\/([^/]+)\/artifacts$/.exec(url.pathname);
    if (sessionArtifacts && request.method === "GET") {
      const sessionId = sessionArtifacts[1]!;
      const controller = await registry.get(sessionId);
      const artifacts = controller.session.sessionManager.getHeader().artifacts ?? [];
      const entries: SessionArtifactEntry[] = artifacts
        .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(({ id, name, createdAt, size }) => ({
          sessionId,
          artifactId: id,
          name,
          createdAt,
          size,
        }));
      return Response.json(entries);
    }
    const attached = /^\/api\/sessions\/([^/]+)\/artifact-attachments\/([^/]+)\/([^/]+)$/.exec(
      url.pathname,
    );
    if (attached) {
      if (!["GET", "HEAD"].includes(request.method)) throw new HttpError(405, "method_not_allowed");
      const target = await registry.get(attached[1]!);
      const ref = target.snapshot.state.messages
        .flatMap((message) =>
          message.role === "user" ? queuedContent(message.content).artifacts : [],
        )
        .find((item) => item.sessionId === attached[2] && item.artifactId === attached[3]);
      const file = ref && (await attachmentFile(target, ref));
      if (!file || !ref) throw new HttpError(404, "file_not_found");
      return streamSessionFile(
        request,
        await openArtifactFile(file),
        ref.name,
        url.searchParams.get("preview") === "1",
        true,
      );
    }
    const match = /^\/api\/sessions\/([^/]+)\/artifacts\/([^/]+)(\/reveal)?$/.exec(url.pathname);
    if (!match) return;
    const controller = await registry.get(match[1]!);
    return registry.withProject(controller.workspaceId, async () => {
      const manager = controller.session.sessionManager;
      const id = match[2]!;
      if (id === "archive" && !match[3] && request.method === "GET")
        return downloadArtifactArchive(manager, url.searchParams.getAll("id"));
      if (!match[3] && request.method === "DELETE") {
        if (!(await manager.deleteArtifact(id))) throw new HttpError(404, "file_not_found");
        registry.events.publish({ type: "sessions.changed", workspaceId: controller.workspaceId });
        return new Response(null, { status: 204 });
      }
      if (!match[3] && request.method === "PUT") {
        const body = await readBody(request);
        if (typeof body.favorite !== "boolean") throw new HttpError(400, "invalid_favorite");
        const saved = await manager.favoriteArtifact(id, body.favorite);
        if (!saved) throw new HttpError(404, "file_not_found");
        return Response.json({ favoritedAt: saved.favoritedAt });
      }
      const artifact = manager.getHeader().artifacts?.find((item) => item.id === id);
      const file = await manager.artifactFile(id)?.catch(() => undefined);
      if (!file || !artifact) throw new HttpError(404, "file_not_found");
      if (match[3] && request.method === "POST") {
        await revealSession(file);
        return Response.json({});
      }
      if (match[3] || !["GET", "HEAD"].includes(request.method))
        throw new HttpError(405, "method_not_allowed");
      return streamSessionFile(
        request,
        await openArtifactFile(file),
        artifact.name,
        url.searchParams.get("preview") === "1",
        true,
      );
    });
  };

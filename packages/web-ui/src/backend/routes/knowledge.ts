import { KnowledgeManager } from "@loop/coding-agent";
import type { BusinessContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import { readBody, requiredString } from "../http/input";
import type { SessionRegistry } from "../session-registry";

export const knowledgeRoutes =
  (registry: SessionRegistry) => async (request: Request, url: URL, context: BusinessContext) => {
    const project = /^\/api\/workspaces\/([^/]+)\/knowledge$/.exec(url.pathname)?.[1];
    if (!project) return;
    if (context.remote) throw new HttpError(403, "forbidden");
    const { cwd } = await registry.projects.get(project);
    const manager = new KnowledgeManager(cwd, registry.loop.agentDir);
    if (request.method === "POST") {
      const body = await readBody(request);
      const action = requiredString(body, "action");
      if (action === "add") await manager.add(requiredString(body, "source"), request.signal);
      else {
        const id = requiredString(body, "id");
        if (action === "refresh") await manager.refresh(id, request.signal);
        else if (action === "remove") manager.remove(id);
        else if (action === "enable" || action === "disable")
          manager.setEnabled(id, action === "enable");
        else throw new HttpError(400, "invalid_action");
      }
    } else if (request.method !== "GET") throw new HttpError(405, "method_not_allowed");
    return Response.json(
      { bases: manager.list(), embedding: manager.embeddingConfigured },
      { headers: { "Cache-Control": "no-store" } },
    );
  };

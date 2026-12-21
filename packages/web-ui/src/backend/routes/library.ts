import { KnowledgeLibrary, KnowledgeResources } from "@loop/coding-agent";
import type { LibrarySnapshot } from "../../shared/knowledge";
import type { BusinessContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import { readBody, requiredString } from "../http/input";
import type { SessionRegistry } from "../session-registry";

const selection = (ids: unknown): string[] => {
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > KnowledgeLibrary.limits.documents ||
    !ids.every((id) => typeof id === "string" && id.length > 0)
  )
    throw new HttpError(400, "invalid_selection");
  return ids;
};

export const libraryRoutes = (registry: SessionRegistry) => {
  let resources: KnowledgeResources | undefined;
  return async (request: Request, url: URL, context: BusinessContext) => {
    const session = /^\/api\/sessions\/([^/]+)\/knowledge$/.exec(url.pathname)?.[1];
    if (!session && url.pathname !== "/api/knowledge") return;
    if (context.remote) throw new HttpError(403, "forbidden");
    resources ??= new KnowledgeResources(registry.loop.agentDir);
    const library = new KnowledgeLibrary(registry.loop.agentDir);
    const reply = (data: unknown) =>
      Response.json(data, { headers: { "Cache-Control": "no-store" } });
    if (session) {
      const body = request.method === "POST" ? await readBody(request) : undefined;
      const target = await registry.get(session);
      if (body) {
        const action = requiredString(body, "action");
        if (action === "add") {
          const ids = selection(body.ids);
          if (!resources.status().installed) throw new HttpError(409, "knowledge_models_required");
          await registry.withProject(target.workspaceId, () =>
            library.addSources(session, ids, request.signal, "background"),
          );
        } else if (action === "remove") library.removeSources(session, selection(body.ids));
        else if (action === "move") {
          const from = requiredString(body, "from");
          const source = await registry.get(from);
          if (
            from === session ||
            [source, target].some((item) => item.busy || item.snapshot.state.messages.length)
          )
            throw new HttpError(409, "session_not_draft");
          library.moveSources(from, session);
        } else throw new HttpError(400, "invalid_action");
      } else if (request.method !== "GET") throw new HttpError(405, "method_not_allowed");
      return reply(library.sources(session));
    }
    if (request.method === "GET") {
      const documents = library.list(url.searchParams.get("q") ?? "");
      if (url.searchParams.has("includeLimits"))
        return reply({
          documents,
          models: resources.status(),
          limits: KnowledgeLibrary.limits,
        } satisfies LibrarySnapshot);
      return reply(documents);
    }
    if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
    const body = await readBody(request, 2 * KnowledgeLibrary.limits.documentBytes);
    const action = requiredString(body, "action");
    if (action === "installModels" || action === "pauseModels") {
      if (action === "pauseModels") resources.pause();
      else
        void resources
          .install()
          .then(() => library.list())
          .catch(() => {});
      return reply(resources.status());
    }
    if (action === "retryIndex") {
      if (!resources.status().installed) throw new HttpError(409, "knowledge_models_required");
      return reply(library.retryIndex(requiredString(body, "id")));
    }
    if (action === "open") {
      const file = library.open(requiredString(body, "id"));
      if (!file) throw new HttpError(404, "document_missing");
      return reply(file);
    }
    if (action === "remove" || action === "forget") {
      library.remove(selection(body.ids), action === "forget");
      return reply({});
    }
    const name = requiredString(body, "name");
    if (action === "rename") {
      if (!library.rename(requiredString(body, "id"), name))
        throw new HttpError(404, "document_missing");
      return reply({});
    }
    if (action === "create") return reply({ id: library.add(name, requiredString(body, "text")) });
    if (action === "word") {
      const data = Buffer.from(requiredString(body, "data"), "base64");
      return reply({ id: await library.importWord(name, data, request.signal) });
    }
    throw new HttpError(400, "invalid_action");
  };
};

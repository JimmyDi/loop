import { KnowledgeLibrary } from "@loop/coding-agent";
import type { BusinessContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import { readBody, requiredString } from "../http/input";
import type { SessionRegistry } from "../session-registry";

export const libraryRoutes =
  (registry: SessionRegistry) => async (request: Request, url: URL, context: BusinessContext) => {
    if (url.pathname !== "/api/knowledge") return;
    if (context.remote) throw new HttpError(403, "forbidden");
    const library = new KnowledgeLibrary(registry.loop.agentDir);
    const reply = (data: unknown) =>
      Response.json(data, { headers: { "Cache-Control": "no-store" } });
    if (request.method === "GET") return reply(library.list(url.searchParams.get("q") ?? ""));
    if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
    const body = await readBody(request, 8 * 1024 * 1024);
    const action = requiredString(body, "action");
    if (action === "open") {
      const file = library.open(requiredString(body, "id"));
      if (!file) throw new HttpError(404, "document_missing");
      return reply(file);
    }
    if (action === "remove" || action === "forget") {
      if (
        !Array.isArray(body.ids) ||
        body.ids.length < 1 ||
        body.ids.length > 500 ||
        !body.ids.every((id) => typeof id === "string")
      )
        throw new HttpError(400, "invalid_selection");
      library.remove(body.ids, action === "forget");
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

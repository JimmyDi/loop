import { KnowledgeLibrary, KnowledgeResources, KnowledgeOcr } from "@loop/coding-agent";
import { setImmediate } from "node:timers/promises";

import { knowledgeModelsReady, type LibrarySnapshot } from "../../shared/knowledge";
import type { BusinessContext } from "../http/business-context";
import { knowledgePreview } from "./knowledge-preview";
import { knowledgeBatches } from "./knowledge-batch";
import { importKnowledge, knowledgeUploads } from "./knowledge-upload";
import { HttpError } from "../http/errors";
import { readBody, requiredString } from "../http/input";
import type { SessionRegistry } from "../session-registry";

const requireModels = (resources: KnowledgeResources) => {
  if (!knowledgeModelsReady(resources.status()))
    throw new HttpError(409, "knowledge_models_required");
};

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

export const promptSources = (agentDir: string | undefined, session: string, ids: unknown) => {
  const selected = new Set(selection(ids));
  return new KnowledgeLibrary(agentDir)
    .sources(session)
    .filter(({ id }) => selected.has(id))
    .map(({ id, name }) => ({ id, name }));
};

const readPage = (library: KnowledgeLibrary, params: URLSearchParams) => {
  const order = params.get("order") ?? "desc";
  if (order !== "asc" && order !== "desc") throw new HttpError(400, "invalid_order");
  try {
    return library.page({
      search: params.get("q") ?? "",
      ascending: order === "asc",
      cursor: params.get("cursor") ?? undefined,
      limit: params.has("limit") ? Number(params.get("limit")) : undefined,
    });
  } catch (error) {
    if (error instanceof Error && ["invalid_cursor", "invalid_limit"].includes(error.message))
      throw new HttpError(400, error.message);
    throw error;
  }
};

export const libraryRoutes = (registry: SessionRegistry) => {
  const batches = knowledgeBatches();
  const uploads = knowledgeUploads();
  let resources: KnowledgeResources | undefined;
  let ocr: KnowledgeOcr | undefined;
  return async (request: Request, url: URL, context: BusinessContext) => {
    const session = /^\/api\/sessions\/([^/]+)\/knowledge$/.exec(url.pathname)?.[1];
    const upload = url.pathname === "/api/knowledge/upload";
    const models = url.pathname === "/api/knowledge/models";
    if (!session && !upload && !models && url.pathname !== "/api/knowledge") return;
    if (context.remote) throw new HttpError(403, "forbidden");
    resources ??= new KnowledgeResources(registry.loop.agentDir);
    ocr ??= new KnowledgeOcr(registry.loop.agentDir);
    const reply = (data: unknown) =>
      Response.json(data, { headers: { "Cache-Control": "no-store" } });
    if (models) {
      if (request.method !== "GET") throw new HttpError(405, "method_not_allowed");
      return reply(url.searchParams.get("group") === "ocr" ? ocr.status() : resources.status());
    }
    const library = new KnowledgeLibrary(registry.loop.agentDir);
    if (upload) {
      if (request.method === "POST") requireModels(resources);
      const batch = url.searchParams.get("batch");
      if (batch !== null) {
        const result = await batches(library, batch, request.method, (signal, report) =>
          importKnowledge(library, request, url, AbortSignal.any([request.signal, signal]), report),
        );
        return reply(result ?? {});
      }
      return reply((await uploads(library, request, url)) ?? {});
    }
    if (session) {
      const body = request.method === "POST" ? await readBody(request) : undefined;
      const target = await registry.get(session);
      if (body) {
        const action = requiredString(body, "action");
        if (action === "page" || action === "open")
          return reply(
            await knowledgePreview(
              registry.loop.agentDir,
              session,
              requiredString(body, "id"),
              action === "page" ? (body.page ?? null) : undefined,
              request.signal,
            ),
          );
        if (action === "add") {
          const ids = selection(body.ids);
          requireModels(resources);
          await registry.withProject(target.workspaceId, () => {
            const statuses = library.indexStatuses(ids);
            if (statuses.length !== new Set(ids).size || statuses.some((item) => !item.ready))
              throw new HttpError(409, "knowledge_not_ready");
            return library.addSources(session, ids, request.signal);
          });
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
      return reply(library.sources(session, { includePages: true }));
    }
    if (request.method === "GET") {
      return reply({
        ...readPage(library, url.searchParams),
        models: resources.status(),
        limits: KnowledgeLibrary.limits,
      } satisfies LibrarySnapshot);
    }
    if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
    const body = await readBody(request, 2 * KnowledgeLibrary.limits.documentBytes);
    const action = requiredString(body, "action");
    if (body.group !== undefined && body.group !== "ocr" && body.group !== "search")
      throw new HttpError(400, "invalid_group");
    const target = body.group === "ocr" ? ocr : resources;
    if (action === "uninstallModels") {
      try {
        await target.uninstall();
      } catch (error) {
        if (
          error instanceof Error &&
          ["knowledge_install_busy", "resource_lock_busy"].includes(error.message)
        )
          throw new HttpError(409, "knowledge_install_busy");
        throw new HttpError(500, "knowledge_uninstall_failed");
      }
      return reply(target.status());
    }
    if (action === "installModels" || action === "pauseModels") {
      if (
        action === "installModels" &&
        (body.group === "ocr" ? resources : ocr).status().phase === "installing"
      )
        throw new HttpError(409, "knowledge_install_busy");
      if (action === "pauseModels") target.pause();
      else
        void target
          .install()
          .then(async () => {
            if (body.group === "ocr") return;
            // Start indexing previously imported files without loading the entire library at once.
            let cursor: string | undefined;
            do {
              await setImmediate();
              cursor = library.page({ cursor }).nextCursor;
            } while (cursor);
          })
          .catch(() => {});
      return reply(target.status());
    }
    if (action === "indexStatus") return reply(library.indexStatuses(selection(body.ids)));
    if (action === "retryIndex") {
      requireModels(resources);
      return reply(library.retryIndex(requiredString(body, "id")));
    }
    if (action === "open") {
      const file = library.open(requiredString(body, "id"));
      if (!file) throw new HttpError(404, "document_missing");
      return reply(file);
    }
    if (action === "remove") {
      library.remove(selection(body.ids));
      return reply({});
    }
    const name = requiredString(body, "name");
    if (action === "rename") {
      if (!library.rename(requiredString(body, "id"), name))
        throw new HttpError(404, "document_missing");
      return reply({});
    }
    if (action !== "create" && action !== "word") throw new HttpError(400, "invalid_action");
    requireModels(resources);
    if (action === "create") return reply({ id: library.add(name, requiredString(body, "text")) });
    const data = Buffer.from(requiredString(body, "data"), "base64");
    return reply({ id: await library.importWord(name, data, request.signal) });
  };
};

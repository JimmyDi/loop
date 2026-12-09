import type { ProjectChangeLayer } from "../../shared/project-changes";
import type { BusinessContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import { listProjectChanges, readProjectChangeDiff } from "../projects/project-changes";
import type { SessionRegistry } from "../session-registry";

const isLayer = (value: string | null): value is ProjectChangeLayer =>
  value === "staged" || value === "unstaged" || value === "untracked";

export const projectChangesRoutes =
  (registry: SessionRegistry) =>
  async (request: Request, url: URL, context: BusinessContext): Promise<Response | undefined> => {
    const match = /^\/api\/sessions\/([^/]+)\/project-changes(\/diff)?$/.exec(url.pathname);
    if (!match) return;
    if (context.remote) throw new HttpError(403, "forbidden");
    if (request.method !== "GET") throw new HttpError(405, "method_not_allowed");
    const { workspaceId } = await registry.get(match[1]);
    if (workspaceId === null) throw new HttpError(404, "project_file_not_found");
    const { cwd } = await registry.projects.get(workspaceId);
    registry.assertAvailable(workspaceId);
    const options = { headers: { "Cache-Control": "no-store" } };
    if (!match[2]) return Response.json(await listProjectChanges(cwd, request.signal), options);
    const path = url.searchParams.get("path");
    const layer = url.searchParams.get("layer");
    if (!path || !isLayer(layer)) throw new HttpError(400, "invalid_project_path");
    return Response.json(await readProjectChangeDiff(cwd, path, layer, request.signal), options);
  };

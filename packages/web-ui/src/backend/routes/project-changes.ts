import type { ProjectChangeLayer } from "../../shared/project-changes";
import type { BusinessContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import {
  listProjectCommits,
  listProjectHistory,
  readProjectHistoryDiff,
} from "../projects/project-change-history";
import { listProjectPulls } from "../projects/project-change-pulls";
import { listProjectChanges, readProjectChangeDiff } from "../projects/project-changes";
import type { SessionRegistry } from "../session-registry";

const isLayer = (value: string | null): value is ProjectChangeLayer =>
  value === "staged" || value === "unstaged" || value === "untracked";

export const projectChangesRoutes =
  (registry: SessionRegistry) =>
  async (request: Request, url: URL, context: BusinessContext): Promise<Response | undefined> => {
    const match = /^\/api\/sessions\/([^/]+)\/project-changes(?:\/(diff|commits|pulls))?$/.exec(
      url.pathname,
    );
    if (!match) return;
    if (context.remote) throw new HttpError(403, "forbidden");
    if (request.method !== "GET") throw new HttpError(405, "method_not_allowed");
    const { workspaceId } = await registry.get(match[1]);
    if (workspaceId === null) throw new HttpError(404, "project_file_not_found");
    const { cwd } = await registry.projects.get(workspaceId);
    registry.assertAvailable(workspaceId);
    const options = { headers: { "Cache-Control": "no-store" } };
    const mode = match[2];
    const scope = url.searchParams.get("scope");
    if (mode === "commits")
      return Response.json(await listProjectCommits(cwd, request.signal), options);
    if (mode === "pulls")
      return Response.json(await listProjectPulls(cwd, request.signal), options);
    const history = scope === "branch" || (!!scope && /^[a-f0-9]{40}([a-f0-9]{24})?$/.test(scope));
    if (scope && !history) throw new HttpError(400, "invalid_project_path");
    if (!mode)
      return Response.json(
        history
          ? await listProjectHistory(cwd, scope!, request.signal)
          : await listProjectChanges(cwd, request.signal),
        options,
      );
    const path = url.searchParams.get("path");
    const layer = url.searchParams.get("layer");
    if (!path) throw new HttpError(400, "invalid_project_path");
    if (history)
      return Response.json(
        await readProjectHistoryDiff(cwd, scope!, path, request.signal),
        options,
      );
    if (!isLayer(layer)) throw new HttpError(400, "invalid_project_path");
    return Response.json(await readProjectChangeDiff(cwd, path, layer, request.signal), options);
  };

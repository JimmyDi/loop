import { filePreviewType } from "../../shared/message-files";
import type { ProjectFilePreview } from "../../shared/project-files";
import type { BusinessContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import { linkedFile, openMessagePath } from "../projects/message-path";
import { searchProjectFiles } from "../projects/project-file-index";
import { listProjectDirectory, openProjectFile } from "../projects/project-files";
import { projectTextPreview } from "../projects/project-text-preview";
import type { SessionRegistry } from "../session-registry";
import {
  referenced,
  sessionFileStreamLimit,
  sessionImagePreviewType,
  streamSessionFile,
} from "./session-files";

const imageLimit = 8 * 1024 * 1024;
const response = (data: ProjectFilePreview) =>
  Response.json(data, { headers: { "Cache-Control": "no-store" } });

export const projectFileRoutes =
  (registry: SessionRegistry) =>
  async (request: Request, url: URL, context: BusinessContext): Promise<Response | undefined> => {
    const match =
      /^\/api\/sessions\/([^/]+)\/project-files(?:\/(open|preview|image|media|search))?$/.exec(
        url.pathname,
      );
    if (!match) return;
    if (context.remote) throw new HttpError(403, "forbidden");
    const mode = match[2];
    const opening = mode === "open";
    if (
      opening
        ? request.method !== "POST"
        : request.method !== "GET" && !(mode === "media" && request.method === "HEAD")
    )
      throw new HttpError(405, "method_not_allowed");
    const controller = await registry.get(match[1]!);
    const { workspaceId } = controller;
    const link = url.searchParams.get("link");
    if (link !== null && mode !== "preview" && mode !== "image" && mode !== "media")
      throw new HttpError(400, "invalid_project_path");
    if (workspaceId === null && !opening && link === null)
      throw new HttpError(404, "project_file_not_found");
    registry.assertAvailable(workspaceId);
    const linked = link === null ? undefined : linkedFile(controller, link);
    const cwd =
      linked?.root ??
      (workspaceId === null
        ? controller.session.sessionManager.getCwd()
        : (await registry.projects.get(workspaceId)).cwd);
    if (opening) {
      if (request.headers.get("content-type") !== "application/json")
        throw new HttpError(400, "invalid_project_path");
      const source: unknown = await request.json().catch(() => null);
      if (typeof source !== "string") throw new HttpError(400, "invalid_project_path");
      const { messages, draft } = controller.snapshot.state;
      if (!referenced(draft ? [...messages, draft] : [...messages], source))
        throw new HttpError(404, "project_file_not_found");
      return openMessagePath(controller, cwd, source);
    }
    const path = linked?.name ?? url.searchParams.get("path") ?? "";
    if (mode === "search") {
      const filter = url.searchParams.get("q") ?? "";
      if (filter.length > 255) throw new HttpError(400, "invalid_project_file_filter");
      return Response.json(await searchProjectFiles(cwd, filter, request.signal), {
        headers: { "Cache-Control": "no-store" },
      });
    }

    const rawOffset = url.searchParams.get("offset") ?? "0";
    const offset = Number(rawOffset);
    if (!/^\d+$/.test(rawOffset) || !Number.isSafeInteger(offset))
      throw new HttpError(400, "project_file_offset_unavailable");
    if (!mode)
      return Response.json(
        await listProjectDirectory(cwd, path, { offset, signal: request.signal }),
        {
          headers: { "Cache-Control": "no-store" },
        },
      );

    const hasExtension = path.split("/").at(-1)?.includes(".");
    const media = hasExtension ? filePreviewType(path) : undefined;
    const kind =
      hasExtension && sessionImagePreviewType(path)
        ? "image"
        : media === "audio" || media === "video"
          ? media
          : undefined;
    const streamMode = kind === "image" ? "image" : kind && "media";
    if (mode !== "preview" && mode !== streamMode)
      throw new HttpError(404, "project_file_not_found");

    const limit = kind === "image" ? imageLimit : sessionFileStreamLimit;
    const { file, size } = await openProjectFile(cwd, path);
    if (mode !== "preview" && size <= BigInt(limit))
      return streamSessionFile(request, file, path, true, kind === "image", limit);

    try {
      if (mode !== "preview") throw new HttpError(404, "project_file_not_found");
      if (kind) return response({ kind: size > BigInt(limit) ? "too-large" : kind });
      const paged = /\.jsonl?$/i.test(path) && (!linked || size > 512n * 1024n);
      return response(await projectTextPreview(file, size, paged, offset));
    } finally {
      await file.close();
    }
  };

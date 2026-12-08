import { filePreviewType } from "../../shared/message-files";
import type { ProjectFilePreview } from "../../shared/project-files";
import type { BusinessContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import { searchProjectFiles } from "../projects/project-file-index";
import { listProjectDirectory, openProjectFile } from "../projects/project-files";
import { projectTextPreview } from "../projects/project-text-preview";
import type { SessionRegistry } from "../session-registry";
import {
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
      /^\/api\/sessions\/([^/]+)\/project-files(?:\/(preview|image|media|search))?$/.exec(
        url.pathname,
      );
    if (!match) return;
    if (context.remote) throw new HttpError(403, "forbidden");
    const mode = match[2];
    if (request.method !== "GET" && !(mode === "media" && request.method === "HEAD"))
      throw new HttpError(405, "method_not_allowed");
    const { workspaceId } = await registry.get(match[1]!);
    if (workspaceId === null) throw new HttpError(404, "project_file_not_found");
    const { cwd } = await registry.projects.get(workspaceId);
    registry.assertAvailable(workspaceId);
    const path = url.searchParams.get("path") ?? "";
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
      return response(await projectTextPreview(file, size, /\.jsonl?$/i.test(path), offset));
    } finally {
      await file.close();
    }
  };

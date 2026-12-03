import { constants } from "node:fs";
import { open } from "node:fs/promises";

import { isUploadName, MAX_UPLOAD_BYTES } from "../../shared/attachment-uploads";
import type { ArtifactRef } from "../../shared/artifacts";
import { localContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import type { SessionRegistry } from "../session-registry";
import { streamSessionFile } from "./session-files";

async function* uploadBytes(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_UPLOAD_BYTES) throw new HttpError(413, "attachment_upload_too_large");
      yield value;
    }
    if (!size) throw new HttpError(400, "invalid_attachment_upload");
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export const attachmentUploadRoutes =
  (registry: SessionRegistry) =>
  async (request: Request, url: URL, context = localContext): Promise<Response | undefined> => {
    if (context.remote) return;
    const match = /^\/api\/sessions\/([^/]+)\/attachment-uploads(?:\/([a-f0-9-]{36}))?$/.exec(
      url.pathname,
    );
    if (!match) return;
    const controller = await registry.get(match[1]!);
    const sessionId = controller.session.sessionId;
    const manager = controller.session.sessionManager;
    const uploadId = match[2];
    if (uploadId && ["GET", "HEAD"].includes(request.method)) {
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(uploadId))
        throw new HttpError(404, "file_not_found");
      const file = await manager.findArtifactAttachment(sessionId, uploadId);
      if (!file || !isUploadName(file.name)) throw new HttpError(404, "file_not_found");
      const handle = await open(
        file.path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      ).catch(() => {
        throw new HttpError(404, "file_not_found");
      });
      return streamSessionFile(request, handle, file.name, false);
    }
    if (uploadId || request.method !== "POST") throw new HttpError(405, "method_not_allowed");
    const name = url.searchParams.get("name") ?? "";
    if (!isUploadName(name) || !request.body) throw new HttpError(400, "invalid_attachment_upload");
    if (Number(request.headers.get("content-length")) > MAX_UPLOAD_BYTES)
      throw new HttpError(413, "attachment_upload_too_large");
    const bytes = uploadBytes(request.body, request.signal);
    return registry.withProject(controller.workspaceId, async () => {
      if (!manager.getSessionFile()) throw new HttpError(409, "session_not_saved");
      const saved = await manager.saveUploadedAttachment(name, bytes, request.signal);
      const ref: ArtifactRef = {
        sessionId,
        artifactId: saved.id,
        name: saved.name,
        uploaded: true,
      };
      return Response.json(ref, { status: 201 });
    });
  };

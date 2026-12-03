import type { ArtifactAttachment, ArtifactRef } from "../shared/artifacts";
import { isUploadName } from "../shared/attachment-uploads";
import { HttpError } from "./http/errors";
import type { SessionController } from "./session-controller";
import type { SessionRegistry } from "./session-registry";

export const copyArtifactAttachments = async (
  registry: SessionRegistry,
  target: SessionController,
  refs: ArtifactRef[],
): Promise<ArtifactAttachment[]> => {
  const targetManager = target.session.sessionManager;
  if (!targetManager.getSessionFile()) throw new HttpError(409, "session_not_saved");
  const result: ArtifactAttachment[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    const key = ref.sessionId + "/" + ref.artifactId;
    if (seen.has(key)) continue;
    seen.add(key);
    if (ref.uploaded) {
      if (!isUploadName(ref.name)) throw new HttpError(400, "invalid_attachment_upload");
      const local = { ...ref, sessionId: target.session.sessionId };
      const path = await attachmentFile(target, local);
      if (path) {
        result.push({ ...local, path });
        continue;
      }
      if (local.sessionId === ref.sessionId) throw new HttpError(404, "file_not_found");
      const origin = await registry.get(ref.sessionId);
      const upload = await resolveLocalUpload(origin, ref);
      const copy = await targetManager.copyUploadedAttachment(
        origin.session.sessionManager,
        ref.artifactId,
        upload.name,
      );
      if (!copy) throw new HttpError(404, "file_not_found");
      result.push({ ...local, ...copy });
      continue;
    }
    const existing = await targetManager.findArtifactAttachment(ref.sessionId, ref.artifactId);
    if (existing) {
      result.push({ ...ref, ...existing });
      continue;
    }
    const source = await registry.get(ref.sessionId);
    const manager = source.session.sessionManager;
    const copy = await targetManager.copyArtifactAttachment(manager, ref.artifactId);
    if (!copy) throw new HttpError(404, "file_not_found");
    result.push({ ...ref, ...copy });
  }
  return result;
};

export const resolveLocalUpload = async (
  target: SessionController,
  ref: ArtifactRef,
): Promise<ArtifactAttachment> => {
  if (!ref.uploaded || ref.sessionId !== target.session.sessionId || !isUploadName(ref.name))
    throw new HttpError(400, "invalid_attachment_upload");
  const file = await attachmentFile(target, ref);
  if (!file) throw new HttpError(404, "file_not_found");
  return { ...ref, path: file };
};

export const attachmentFile = async (target: SessionController, ref: ArtifactRef) => {
  const saved = await target.session.sessionManager.findArtifactAttachment(
    ref.sessionId,
    ref.artifactId,
  );
  return saved?.name === ref.name ? saved.path : undefined;
};

import { promptSources } from "./library";
import type { SessionController } from "../session-controller";
import type { SessionRegistry } from "../session-registry";
import type { BusinessContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import { requiredString } from "../http/input";
import { validImages } from "../../shared/prompt-images";
import { validTextFiles } from "../../shared/prompt-files";
import { validPromptForm } from "../../shared/prompt-form";
import { validArtifactRefs } from "../../shared/artifacts";
import { copyArtifactAttachments } from "../artifact-attachments";

export const promptRoute = async (
  request: Request,
  body: Record<string, unknown>,
  controller: SessionController,
  registry: SessionRegistry,
  context: BusinessContext,
) => {
  const requestId = requiredString(body, "requestId");
  if (requestId.length > 128) throw new HttpError(400, "invalid_requestId");
  const images = body.images ?? [];
  const files = body.files ?? [];
  const skills = body.skills ?? [];
  const artifacts = body.artifacts ?? [];
  if (!validArtifactRefs(artifacts) || (context.remote && artifacts.length))
    throw new HttpError(400, "invalid_artifacts");
  const form = body.form;
  if (form !== undefined && !validPromptForm(form)) throw new HttpError(400, "invalid_form");
  if (body.steering !== undefined && typeof body.steering !== "boolean")
    throw new HttpError(400, "invalid_steering");
  if (
    !Array.isArray(skills) ||
    skills.length > 8 ||
    skills.some((id) => typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id))
  )
    throw new HttpError(400, "invalid_skill_selection");
  if (!validImages(images)) throw new HttpError(400, "invalid_images");
  if (!validTextFiles(files)) throw new HttpError(400, "invalid_text_files");
  if (
    typeof body.text !== "string" ||
    (!body.text.trim() && (form || (!images.length && !files.length && !artifacts.length)))
  )
    throw new HttpError(400, "invalid_text");
  if (context.remote && body.knowledgeSourceIds !== undefined)
    throw new HttpError(403, "forbidden");
  const sources =
    body.knowledgeSourceIds === undefined
      ? undefined
      : promptSources(
          registry.loop.agentDir,
          controller.session.sessionId,
          body.knowledgeSourceIds,
        );
  await controller.prepareSkills(requestId, skills as string[], request.signal);
  if (body.streamId !== undefined && body.streamId !== controller.snapshot.streamId)
    throw new HttpError(409, "delivery_unknown");
  const attachments = artifacts.length
    ? await registry.withProject(controller.workspaceId, () =>
        copyArtifactAttachments(registry, controller, artifacts),
      )
    : undefined;
  const runId = controller.prompt(
    requestId,
    body.text,
    images,
    files,
    skills as string[],
    body.steering === true,
    form,
    attachments,
    sources,
  );
  return Response.json({ runId }, { status: 202 });
};

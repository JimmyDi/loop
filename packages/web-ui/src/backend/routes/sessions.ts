import { planningRoute } from "./session-planning";
import type { UserInputAnswer } from "../../shared/protocol";
import { revealSession } from "./session-reveal";
import { navigationRoute } from "./session-navigation";
import { queueRoute } from "./session-queue";
import { pageSnapshot } from "../../shared/session-history";
import { readBody, requiredString, sessionWorkspace } from "../http/input";
import { historyRoute } from "./session-history";
import { HttpError } from "../http/errors";
import type { SessionRegistry } from "../session-registry";
import { isModelEffort, isPermissionPreset } from "@loop/coding-agent";
import { validImages } from "../../shared/prompt-images";
import { validTextFiles } from "../../shared/prompt-files";

import { localContext } from "../http/business-context";
import { validPromptForm } from "../../shared/prompt-form";

export const sessionRoutes =
  (registry: SessionRegistry) =>
  async (request: Request, url: URL, context = localContext): Promise<Response | undefined> => {
    const method = request.method;
    if (url.pathname === "/api/models" && method === "GET") {
      return Response.json(await registry.loop.models());
    }
    if (url.pathname === "/api/sessions") {
      if (method === "GET") {
        const id =
          url.searchParams.get("scope") === "global" ? null : url.searchParams.get("workspaceId");
        if (id === null && url.searchParams.get("scope") !== "global")
          throw new HttpError(400, "invalid_workspaceId");
        const archived = url.searchParams.get("archived") === "true";
        return Response.json(
          (await registry.list(id)).filter(
            (session) =>
              !!session.archived === archived && (archived || session.userMessageCount > 0),
          ),
        );
      }
      if (method === "POST") {
        const body = await readBody(request);
        const controller = await registry.create(sessionWorkspace(body));
        return Response.json(pageSnapshot(controller.snapshot), { status: 201 });
      }
    }
    const match = url.pathname.match(
      /^\/api\/sessions\/([^/]+)(?:\/(navigation|reveal|history|prompt|queue|resume|abort|flush|compact|model|events|title|permission|mode|execute-plan|skip-plan|approvals|user-input|read|unread|pin)(?:\/([^/]+))?)?$/,
    );
    if (!match) return;
    const [, id, action, requestId] = match;
    if ((action === "approvals" || action === "user-input") !== !!requestId) return;
    if (action === "pin") {
      if (method !== "PUT") throw new HttpError(405, "method_not_allowed");
      const body = await readBody(request);
      if (typeof body.pinned !== "boolean") throw new HttpError(400, "invalid_pinned_state");
      const pinnedAt = await registry.setPinned(sessionWorkspace(body), id!, body.pinned);
      return Response.json({ pinnedAt: pinnedAt ?? null });
    }
    if (action === "read" || action === "unread") {
      if (method !== "PUT") throw new HttpError(405, "method_not_allowed");
      const body = await readBody(request);
      if (action === "unread") {
        const unread = await registry.updateReadState(sessionWorkspace(body), id!, "unread");
        return Response.json({ unread });
      }
      if (
        typeof body.messageCount !== "number" ||
        !Number.isSafeInteger(body.messageCount) ||
        body.messageCount < 0
      )
        throw new HttpError(400, "invalid_read_message_count");
      const read = await registry.updateReadState(sessionWorkspace(body), id!, body.messageCount);
      return Response.json({ read });
    }
    const body =
      action === "prompt" ||
      action === "model" ||
      action === "permission" ||
      action === "mode" ||
      action === "execute-plan" ||
      action === "skip-plan" ||
      action === "approvals" ||
      action === "user-input" ||
      (action === "title" && method === "PUT")
        ? await readBody(request, action === "prompt" ? Infinity : undefined)
        : {};
    const controller = await registry.get(id!);
    registry.assertAvailable(controller.workspaceId);
    if (action === "navigation") return navigationRoute(request, controller);
    if (action === "reveal") {
      if (method !== "POST") throw new HttpError(405, "method_not_allowed");
      await revealSession(controller.session.sessionManager.getSessionFile());
      return new Response(null, { status: 204 });
    }
    if (action === "queue" || action === "resume") return queueRoute(request, action, controller);
    if (!action && method === "GET") return Response.json(pageSnapshot(controller.snapshot));
    const history = historyRoute(request, url, action, controller);
    if (history) return history;
    if (action === "user-input" && method === "POST") {
      if (
        !controller.session.respondToUserInput?.({
          sessionId: id!,
          requestId: requestId!,
          answers: body.answers as UserInputAnswer[],
        })
      )
        throw new HttpError(409, "user_input_not_pending");
      return Response.json(pageSnapshot(controller.snapshot));
    }
    if (action === "approvals" && method === "POST") {
      if (
        body.decision !== "allowed-once" &&
        body.decision !== "allowed-session" &&
        body.decision !== "rejected"
      )
        throw new HttpError(400, "invalid_approval_decision");
      controller.approvals.respond(requestId!, body.decision, context.remote);
      return Response.json(pageSnapshot(controller.snapshot));
    }
    if (action === "prompt" && method === "POST") {
      const requestId = requiredString(body, "requestId");
      if (requestId.length > 128) throw new HttpError(400, "invalid_requestId");
      const images = body.images ?? [];
      const files = body.files ?? [];
      const skills = body.skills ?? [];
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
        (!body.text.trim() && (form || (!images.length && !files.length)))
      )
        throw new HttpError(400, "invalid_text");
      await controller.prepareSkills(requestId, skills as string[], request.signal);
      if (body.streamId !== undefined && body.streamId !== controller.snapshot.streamId)
        throw new HttpError(409, "delivery_unknown");
      const runId = controller.prompt(
        requestId,
        body.text,
        images,
        files,
        skills as string[],
        body.steering === true,
        form,
      );
      return Response.json({ runId }, { status: 202 });
    }
    const planning = await planningRoute(request, action, body, controller);
    if (planning) return planning;
    if (action === "permission" && method === "PUT") {
      if (!isPermissionPreset(body.preset)) throw new HttpError(400, "invalid_permission_preset");
      const preset = body.preset;
      await controller.command("permission", () => controller.session.setPermissionPreset(preset));
    } else if (action === "compact" && method === "POST") {
      if (!controller.session.compact) throw new HttpError(400, "compaction_unavailable");
      await controller.command("compact", () => controller.session.compact!());
    } else if (action === "title" && method === "PUT") {
      const title = requiredString(body, "title");
      await controller.command("title", () => controller.session.renameTitle(title));
    } else if (action === "title" && method === "POST") {
      await controller.command("title", () => controller.session.refreshTitle());
    } else if (action === "abort" && method === "POST") await controller.abort();
    else if (action === "flush" && method === "POST") {
      await controller.command("flush", () => controller.session.flush());
    } else if (action === "model" && method === "PUT") {
      if (body.effort !== undefined && !isModelEffort(body.effort))
        throw new HttpError(400, "invalid_model_effort");
      const choice = { provider: requiredString(body, "provider"), id: requiredString(body, "id") };
      const model = (await registry.loop.models()).find(
        (model) => model.provider === choice.provider && model.id === choice.id,
      );
      if (
        isModelEffort(body.effort) &&
        body.effort !== "default" &&
        !model?.efforts?.includes(body.effort)
      )
        throw new HttpError(400, "invalid_model_effort");
      await controller.command("model", () =>
        registry.loop.setModel(controller.session, {
          ...choice,
          ...(isModelEffort(body.effort) ? { effort: body.effort } : {}),
        }),
      );
    } else throw new HttpError(405, "method_not_allowed");
    return Response.json(pageSnapshot(controller.snapshot));
  };

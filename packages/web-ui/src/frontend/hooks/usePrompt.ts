import { useEffect, useRef, useState } from "react";

import type { SessionSnapshot } from "../../shared/protocol";
import { api, ApiError, timedCommand } from "../lib/api";
import { useRequests } from "../state/request-store";
import type { PendingRequest } from "../state/request-store";
import { useWorkspace } from "../state/workspace-store";
import type { PromptImage } from "../../shared/prompt-images";
import type { PromptFile } from "../../shared/prompt-files";
import type { PromptForm } from "../../shared/prompt-form";
import type { ArtifactRef } from "../../shared/artifacts";
import type { PromptControl, PromptSubmission, PromptTextInput } from "./prompt-types";

const EMPTY_IMAGES: PromptImage[] = [];
const EMPTY_FILES: PromptFile[] = [];
const EMPTY_ARTIFACTS: ArtifactRef[] = [];

const acknowledged = (snapshot: SessionSnapshot, request: PendingRequest) =>
  snapshot.requestId === request.requestId ||
  snapshot.acceptedRequestIds?.includes(request.requestId) ||
  snapshot.state.queue?.some((item) => item.id === request.requestId);

const releaseDraft = (id: string, request: PendingRequest) => {
  if (useRequests.getState().pending[id]?.requestId !== request.requestId) return;
  const workspace = useWorkspace.getState();
  if (request.preserveDraft) {
    useRequests.getState().put(id);
    return;
  }
  if (request.draftSources?.length)
    workspace.updateDraftSources(id, "remove", request.draftSources);
  if (workspace.drafts[id] === request.text) workspace.draft(id, "");
  if (JSON.stringify(workspace.images[id] ?? []) === JSON.stringify(request.images ?? []))
    workspace.attach(id, []);
  if (JSON.stringify(workspace.files[id] ?? []) === JSON.stringify(request.files ?? []))
    workspace.attachFiles(id, []);
  if (
    request.artifacts?.length &&
    JSON.stringify(workspace.artifactAttachments[id] ?? []) === JSON.stringify(request.artifacts)
  )
    workspace.attachArtifacts(id, []);
  if (
    JSON.stringify((workspace.skills[id] ?? []).map((skill) => skill.id)) ===
    JSON.stringify(request.skills ?? [])
  )
    workspace.removeSkill(id);
  useRequests.getState().put(id);
};

export const usePrompt = (snapshot: SessionSnapshot, hasProject = true): PromptControl => {
  const id = snapshot.sessionId;
  const text = useWorkspace((state) => state.drafts[id] ?? "");
  const images = useWorkspace((state) => state.images[id] ?? EMPTY_IMAGES);
  const files = useWorkspace((state) => state.files[id] ?? EMPTY_FILES);
  const artifacts = useWorkspace((state) => state.artifactAttachments[id] ?? EMPTY_ARTIFACTS);
  const hasContent = Boolean(text.trim() || images.length || files.length || artifacts.length);
  const skills = useWorkspace((state) => state.skills[id]);
  const request = useRequests((state) => state.pending[id]);
  const delivery = useRequests((state) => state.delivery[id]);
  const [error, setError] = useState<unknown>();
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const pending = !!request && delivery === "sending";
  const uncertain = !!request && !pending && !acknowledged(snapshot, request);

  useEffect(() => {
    if (request && acknowledged(snapshot, request)) releaseDraft(id, request);
  }, [snapshot, id, request]);

  const submit = async (retry = false, input?: PromptTextInput): Promise<PromptSubmission> => {
    const existing = useRequests.getState().pending[id];
    if (
      !hasProject ||
      (snapshot.operation !== "idle" && snapshot.operation !== "prompt") ||
      snapshot.state.hasPendingSave
    )
      return "skipped";
    if (existing && useRequests.getState().delivery[id] === "sending") return "skipped";
    if (retry ? !existing : existing || (input ? !input.text.trim() : !hasContent))
      return "skipped";
    setError(undefined);
    const draftSources = useWorkspace.getState().draftSources[id];
    const next = existing ?? {
      requestId: crypto.randomUUID(),
      text: input?.text ?? text,
      streamId: snapshot.streamId,
      ...(input
        ? { preserveDraft: true, steering: input.steering, form: input.form }
        : {
            ...(draftSources?.length ? { draftSources } : {}),
            ...(images.length ? { images } : {}),
            ...(files.length ? { files } : {}),
            ...(artifacts.length ? { artifacts } : {}),
            ...(skills?.length ? { skills: skills.map((skill) => skill.id) } : {}),
          }),
    };
    useRequests.getState().put(id, next, "sending");
    try {
      if (retry) {
        const current = await api<SessionSnapshot>("/sessions/" + id);
        if (acknowledged(current, next)) {
          releaseDraft(id, next);
          return "accepted";
        }
        if (current.streamId !== next.streamId)
          throw new ApiError(
            "delivery_unknown",
            "Server restarted; inspect history before sending again.",
            409,
          );
      }
      await timedCommand("/sessions/" + id + "/prompt", {
        requestId: next.requestId,
        streamId: next.streamId,
        text: next.text,
        images: next.images,
        files: next.files,
        ...(next.draftSources?.length ? { knowledgeSourceIds: next.draftSources } : {}),
        ...(next.artifacts?.length ? { artifacts: next.artifacts } : {}),
        form: next.form,
        skills: next.skills,
        ...(next.steering ? { steering: true } : {}),
      });
      releaseDraft(id, next);
      return "accepted";
    } catch (error) {
      if (acknowledged(latest.current, next)) return "accepted";
      if (useRequests.getState().pending[id]?.requestId !== next.requestId) return "uncertain";
      setError(error);
      if (error instanceof ApiError && error.status < 500) {
        useRequests.getState().put(id);
        return "rejected";
      }
      useRequests.getState().markDelivery(id, next.requestId);
      return "uncertain";
    }
  };

  return {
    submitted: false,
    text,
    images,
    files,
    artifacts,
    hasContent,
    setText: (value: string, followingSkills?: string[]) =>
      useWorkspace.getState().draft(id, value, followingSkills),
    submit: async (retry = false): Promise<void> => {
      await submit(retry);
    },
    submitText: (value: string, steering = false, form?: PromptForm) =>
      submit(false, { text: value, steering, form }),
    pending,
    error,
    uncertain,
  };
};

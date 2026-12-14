import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { artifactHref } from "../../shared/artifacts";
import type { ArtifactGroup, ArtifactRef, SessionArtifactEntry } from "../../shared/artifacts";
import type { SessionSnapshot } from "../../shared/protocol";
import { ApiError, command } from "../lib/api";
import { useWorkspace } from "../state/workspace-store";
import { useAsyncAction } from "./useAsyncAction";
import type { usePanelTabs } from "./usePanelTabs";

const queryKey = ["artifacts"];

export const useArtifactActions = (
  panel: ReturnType<typeof usePanelTabs>,
  {
    data,
    deselect,
    favoritesOnly,
  }: {
    data?: ArtifactGroup[];
    deselect?(ref: ArtifactRef): void;
    favoritesOnly?: boolean;
  } = {},
) => {
  const client = useQueryClient();
  const action = useAsyncAction();
  const removal = useAsyncAction();
  const [targets, setTargets] = useState<ArtifactRef[]>([]);
  const update = (
    ref: ArtifactRef,
    transform: (items: ArtifactGroup["artifacts"]) => ArtifactGroup["artifacts"],
  ) =>
    client.setQueryData<ArtifactGroup[]>(queryKey, (groups) =>
      groups?.flatMap((group) => {
        if (group.id !== ref.sessionId) return [group];
        const artifacts = transform(group.artifacts);
        return artifacts.length ? [{ ...group, artifacts }] : [];
      }),
    );

  const favorite = (ref: ArtifactRef, saved: boolean) =>
    void action.run(async () => {
      const { favoritedAt } = await command<{ favoritedAt?: string }>(
        artifactHref(ref).slice(4),
        { favorite: !saved },
        "PUT",
      );
      if (favoritesOnly && saved) deselect?.(ref);
      update(ref, (items) =>
        items.map((item) => (item.id === ref.artifactId ? { ...item, favoritedAt } : item)),
      );
    });

  const reveal = (ref: ArtifactRef) =>
    void action.run(() => command(artifactHref(ref).slice(4) + "/reveal"));

  const newTask = (items: ArtifactRef[]) =>
    void action.run(async () => {
      const snapshot = await command<SessionSnapshot>("/sessions", { workspaceId: null });
      const workspace = useWorkspace.getState();
      workspace.attachArtifacts(snapshot.sessionId, items);
      workspace.open({ id: snapshot.sessionId, workspaceId: null });
    });

  useEffect(() => {
    if (!data) return;
    for (const tab of panel.tabs) {
      if (tab.content.kind !== "artifact") continue;
      const { ref } = tab.content;
      if (
        !data.some(
          (group) =>
            group.id === ref.sessionId &&
            group.artifacts.some((item) => item.id === ref.artifactId),
        )
      ) {
        panel.close(tab.id);
        deselect?.(ref);
      }
    }
  }, [data, panel, deselect]);

  const confirm = () => {
    if (!targets.length) return;
    void removal.run(async () => {
      const failed: ArtifactRef[] = [];
      const removed: ArtifactRef[] = [];
      let failure: unknown;
      for (const target of targets) {
        try {
          await command(artifactHref(target).slice(4), undefined, "DELETE");
        } catch (error) {
          if (
            !(error instanceof ApiError && error.status === 404 && error.code === "file_not_found")
          ) {
            failed.push(target);
            failure ??= error;
            continue;
          }
        }
        removed.push(target);
      }
      await client.cancelQueries({ queryKey });
      for (const target of removed) {
        update(target, (items) => items.filter((item) => item.id !== target.artifactId));
        client.setQueryData<SessionArtifactEntry[]>([...queryKey, target.sessionId], (entries) =>
          entries?.filter((item) => item.artifactId !== target.artifactId),
        );
        deselect?.(target);
        panel.close(artifactHref(target));
      }
      setTargets(failed);
      void client.invalidateQueries({ queryKey });
      if (failed.length) throw failure;
    });
  };
  return {
    ...action,
    favorite,
    reveal,
    newTask,
    deletion: {
      targets,
      pending: removal.pending,
      error: removal.error,
      prompt: (refs: ArtifactRef[]) => {
        removal.clearError();
        setTargets(refs);
      },
      cancel: () => setTargets([]),
      confirm,
    },
  };
};

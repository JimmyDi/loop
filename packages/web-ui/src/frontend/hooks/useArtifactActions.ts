import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { artifactHref } from "../../shared/artifacts";
import type { ArtifactGroup, ArtifactRef } from "../../shared/artifacts";
import { command } from "../lib/api";
import { useAsyncAction } from "./useAsyncAction";
import type { usePanelTabs } from "./usePanelTabs";

const queryKey = ["artifacts"];

export const useArtifactActions = (
  data: ArtifactGroup[] | undefined,
  panel: ReturnType<typeof usePanelTabs>,
  deselect: (ref: ArtifactRef) => void,
  favoritesOnly: boolean,
) => {
  const client = useQueryClient();
  const action = useAsyncAction();
  const removal = useAsyncAction();
  const [target, setTarget] = useState<ArtifactRef>();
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
      if (favoritesOnly && saved) deselect(ref);
      update(ref, (items) =>
        items.map((item) => (item.id === ref.artifactId ? { ...item, favoritedAt } : item)),
      );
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
        deselect(ref);
      }
    }
  }, [data, panel, deselect]);

  const confirm = () => {
    if (!target) return;
    void removal.run(async () => {
      await command(artifactHref(target).slice(4), undefined, "DELETE");
      await client.cancelQueries({ queryKey });
      update(target, (items) => items.filter((item) => item.id !== target.artifactId));
      deselect(target);
      panel.close(artifactHref(target));
      setTarget(undefined);
      void client.invalidateQueries({ queryKey });
    });
  };
  return {
    ...action,
    favorite,
    deletion: {
      target,
      pending: removal.pending,
      error: removal.error,
      prompt: (ref: ArtifactRef) => {
        removal.clearError();
        setTarget(ref);
      },
      cancel: () => setTarget(undefined),
      confirm,
    },
  };
};

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import type { SessionArtifactEntry } from "../../shared/artifacts";
import { api } from "../lib/api";
import { isRemoteClient } from "../lib/remote-session";
import type { usePanelTabs } from "./usePanelTabs";

export const useSessionArtifacts = (
  sessionId: string | undefined,
  panel: ReturnType<typeof usePanelTabs>,
) => {
  const enabled = !!sessionId && !isRemoteClient();
  const query = useQuery({
    queryKey: ["artifacts", sessionId],
    queryFn: ({ signal }) =>
      api<SessionArtifactEntry[]>("/sessions/" + sessionId + "/artifacts", { signal }),
    enabled,
  });
  const artifacts = enabled && Array.isArray(query.data) ? query.data : undefined;

  useEffect(() => {
    if (!artifacts) return;
    for (const { id, content } of panel.tabs) {
      if (
        (content.kind === "session-artifacts" && !artifacts.length) ||
        (content.kind === "artifact" &&
          !artifacts.some((ref) => ref.artifactId === content.ref.artifactId))
      ) {
        panel.close(id);
      }
    }
  }, [artifacts, panel]);

  return artifacts;
};

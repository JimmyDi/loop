import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import type { ProjectChangeDiff, ProjectChanges } from "../../shared/project-changes";
import { api } from "../lib/api";

export const useProjectChanges = (
  sessionId: string,
  visible: boolean,
  running: boolean,
  selected?: string,
) => {
  const client = useQueryClient();
  const key = ["project-changes", sessionId];
  const endpoint = "/sessions/" + encodeURIComponent(sessionId) + "/project-changes";
  const previous = useRef({ visible: false, running });
  useEffect(() => {
    const old = previous.current;
    previous.current = { visible, running };
    if (visible && (!old.visible || (old.running && !running))) {
      void client.invalidateQueries({ queryKey: ["project-changes", sessionId] });
    }
  }, [client, sessionId, visible, running]);
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<ProjectChanges>(endpoint, { signal }),
    enabled: visible,
    retry: false,
  });
  const entries =
    list.data?.kind === "ready"
      ? list.data.changes.filter((change) => change.path === selected)
      : [];
  const diffs = useQueries({
    queries: entries.map(({ path, layer }) => ({
      queryKey: [...key, layer, path],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<ProjectChangeDiff>(endpoint + "/diff?" + new URLSearchParams({ path, layer }), {
          signal,
        }),
      enabled: visible,
      retry: false as const,
    })),
  });
  return { list, entries, diffs, refresh: () => void client.invalidateQueries({ queryKey: key }) };
};

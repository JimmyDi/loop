import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import type {
  ProjectChangeDiff,
  ProjectChangeScope,
  ProjectChanges,
} from "../../shared/project-changes";
import { api } from "../lib/api";

export const useProjectChanges = (
  sessionId: string,
  visible: boolean,
  running: boolean,
  scope: ProjectChangeScope,
  selected?: string,
) => {
  const client = useQueryClient();
  const range = typeof scope === "string" ? scope : scope.commit;
  const history = typeof scope !== "string" || scope === "branch";
  const key = ["project-changes", sessionId, history ? range : "workspace"];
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
    queryFn: ({ signal }) =>
      api<ProjectChanges>(
        history ? endpoint + "?" + new URLSearchParams({ scope: range }) : endpoint,
        { signal },
      ),
    enabled: visible,
    retry: false,
  });
  const changes =
    list.data?.kind === "ready"
      ? list.data.changes.filter((change) => {
          if (scope === "staged") return change.layer === "staged";
          if (scope === "unstaged")
            return change.layer === "unstaged" || change.layer === "untracked";
          return true;
        })
      : [];
  const entries = changes.filter((change) => change.path === selected);
  const diffs = useQueries({
    queries: entries.map(({ path, layer }) => ({
      queryKey: [...key, layer, path],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<ProjectChangeDiff>(
          endpoint +
            "/diff?" +
            new URLSearchParams(history ? { path, scope: range } : { path, layer }),
          {
            signal,
          },
        ),
      enabled: visible,
      retry: false as const,
    })),
  });
  return {
    list,
    changes,
    entries,
    diffs,
    refresh: () =>
      void Promise.all([
        client.invalidateQueries({ queryKey: key }),
        client.invalidateQueries({ queryKey: ["project-change-sources", sessionId] }),
      ]),
  };
};

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import type { SessionSnapshot } from "../../shared/protocol";
import { api, ApiError, command } from "../lib/api";
import { removeSessionPanels } from "../state/panel-tabs-store";
import { useSessions } from "../state/session-store";
import { useWorkspace } from "../state/workspace-store";
import { useSessionEvents } from "./useSessionEvents";

export const useChatWorkspaceSession = (id?: string) => {
  const client = useQueryClient();
  const view = useSessions((state) => (id ? state.views[id] : undefined));
  const query = useQuery({
    queryKey: ["session", id ?? "new"],
    queryFn: ({ signal }) =>
      id
        ? api<SessionSnapshot>("/sessions/" + id, { signal })
        : command<SessionSnapshot>("/sessions", { workspaceId: null }),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  useSessionEvents(query.isSuccess ? (id ?? query.data.sessionId) : undefined);
  useEffect(() => {
    if (id || !query.data || useWorkspace.getState().active) return;
    client.setQueryData(["session", query.data.sessionId], query.data);
    useWorkspace.getState().open({ id: query.data.sessionId, workspaceId: query.data.workspaceId });
  }, [id, query.data, client]);
  useEffect(() => {
    if (id) client.removeQueries({ queryKey: ["session", "new"], exact: true });
  }, [id, client]);
  useEffect(() => {
    if (
      query.error instanceof ApiError &&
      query.error.status === 404 &&
      query.error.code === "session_not_found"
    ) {
      if (id) removeSessionPanels([id]);
      useWorkspace.setState((state) => (state.active?.id === id ? { active: undefined } : state));
    }
  }, [id, query.error]);

  const snapshot = view?.snapshot ?? query.data;
  const connected = view?.connected ?? false;
  return { snapshot, connected, error: query.error, retry: query.refetch };
};

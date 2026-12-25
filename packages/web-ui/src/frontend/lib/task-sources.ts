import type { QueryClient } from "@tanstack/react-query";
import type { TaskSource } from "../../shared/knowledge";
import { useWorkspace } from "../state/workspace-store";
import { api, command } from "./api";

const path = (session: string) => "/sessions/" + encodeURIComponent(session) + "/knowledge";

export const taskPagePreview = (session: string, id: string, page: number) => ({
  queryKey: ["knowledge-page", session, id, page],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api<{ mimeType: string; data: string }>(path(session), {
      method: "POST",
      body: JSON.stringify({ action: "page", id, page }),
      signal,
    }),
  retry: false,
  gcTime: 0,
});

export const taskSourcePreview = (session: string, id: string) => ({
  queryKey: ["knowledge-preview", session, id],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api<{ kind: "text"; text: string }>(path(session), {
      method: "POST",
      body: JSON.stringify({ action: "open", id }),
      signal,
    }),
});

export const taskSources = (session: string) => ({
  queryKey: ["task-sources", session],
  queryFn: ({ signal }: { signal: AbortSignal }) => api<TaskSource[]>(path(session), { signal }),
});

export const updateSources = async (
  client: QueryClient,
  session: string,
  change: { action: "add" | "remove"; ids: string[] } | { action: "move"; from: string },
) => {
  const sources = await command<TaskSource[]>(path(session), change);
  const { queryKey } = taskSources(session);
  await client.cancelQueries({ queryKey });
  client.setQueryData(queryKey, sources);
  if (change.action === "move") client.setQueryData(taskSources(change.from).queryKey, []);
  else useWorkspace.getState().updateDraftSources(session, change.action, change.ids);
};

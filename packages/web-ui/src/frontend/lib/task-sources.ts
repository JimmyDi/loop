import type { QueryClient } from "@tanstack/react-query";
import type { TaskSource } from "../../shared/knowledge";
import { api, command } from "./api";

const path = (session: string) => "/sessions/" + encodeURIComponent(session) + "/knowledge";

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
};

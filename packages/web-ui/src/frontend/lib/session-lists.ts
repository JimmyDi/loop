import type { QueryClient } from "@tanstack/react-query";

import type { ProjectSidebar, SessionSummary } from "../../shared/protocol";

export const sessionLists = (client: QueryClient, workspaceId: string | null) => {
  const queryKey = ["sessions", workspaceId];
  const keys = workspaceId === null ? [queryKey] : [queryKey, ["project-sidebar"]];
  const cancel = () => Promise.all(keys.map((queryKey) => client.cancelQueries({ queryKey })));
  const refresh = () => Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
  const update = (change: (rows: SessionSummary[]) => SessionSummary[]) => {
    client.setQueryData<SessionSummary[]>(queryKey, (rows) => rows && change(rows));
    if (workspaceId !== null) {
      client.setQueryData<ProjectSidebar>(
        ["project-sidebar"],
        (sidebar) => sidebar && { ...sidebar, pinned: change(sidebar.pinned) },
      );
    }
  };
  const pin = (session: SessionSummary, pinnedAt: string | undefined) => {
    const rows = client.setQueryData<SessionSummary[]>(queryKey, (current) =>
      current?.map((item) => (item.id === session.id ? { ...item, pinnedAt } : item)),
    );
    if (workspaceId === null) return;
    client.setQueryData<ProjectSidebar>(["project-sidebar"], (sidebar) => {
      if (!sidebar) return;
      const pinned = sidebar.pinned.filter((item) => item.id !== session.id);
      if (pinnedAt)
        pinned.push(rows?.find((item) => item.id === session.id) ?? { ...session, pinnedAt });
      return { ...sidebar, pinned };
    });
  };
  return { cancel, refresh, update, pin };
};

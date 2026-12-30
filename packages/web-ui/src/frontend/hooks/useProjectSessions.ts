import { queryOptions, useMutation, useQuery } from "@tanstack/react-query";

import type {
  Project,
  ProjectSidebar,
  SessionSnapshot,
  SessionSummary,
} from "../../shared/protocol";
import { desktopDock } from "../lib/desktop-dock";
import { api, command } from "../lib/api";

export const projectSessionsQueryOptions = (workspaceId: string | null) =>
  queryOptions({
    queryKey: ["sessions", workspaceId],
    queryFn: ({ signal }) =>
      api<SessionSummary[]>(
        workspaceId === null
          ? "/sessions?scope=global"
          : "/sessions?workspaceId=" + encodeURIComponent(workspaceId),
        { signal },
      ),
  });

export const useProjectSessions = (workspaceId: string | null, enabled: boolean) => {
  const sessions = useQuery({
    ...projectSessionsQueryOptions(workspaceId),
    enabled,
  });
  const create = useMutation({
    mutationFn: () => command<SessionSnapshot>("/sessions", { workspaceId }),
  });

  return { sessions, create };
};

export const useSidebarSessions = (projects: Project[], enabled = true) => {
  const accessible = new Set(
    projects.filter((project) => project.accessible !== false).map((project) => project.id),
  );
  const global = useQuery({ ...projectSessionsQueryOptions(null), enabled });
  const sidebar = useQuery({
    queryKey: ["project-sidebar"],
    enabled: enabled && accessible.size > 0,
    queryFn: ({ signal }) =>
      api<ProjectSidebar>(
        "/sessions?scope=project-sidebar" + (desktopDock() ? "&unread=true" : ""),
        { signal },
      ),
  });
  return { accessible, global, sidebar };
};

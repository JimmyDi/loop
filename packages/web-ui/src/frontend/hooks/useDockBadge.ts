import { useEffect, useRef } from "react";

import { desktopDock } from "../lib/desktop-dock";
import { useSessions } from "../state/session-store";
import { useProjects } from "./useProjects";
import { useSidebarSessions } from "./useProjectSessions";

export const useDockBadge = (): void => {
  const native = desktopDock();
  const { projects } = useProjects(Boolean(native));
  const { global, sidebar, accessible } = useSidebarSessions(projects.data ?? [], Boolean(native));
  const loading =
    projects.isPending || global.isPending || (accessible.size > 0 && sidebar.isPending);
  const count = useSessions((state) => {
    if (!native) return 0;
    const unread = new Set<string>();
    for (const session of global.data ?? []) {
      if (
        session.workspaceId === null &&
        !session.archived &&
        session.userMessageCount > 0 &&
        session.unread
      )
        unread.add(session.id);
    }
    for (const { id, workspaceId } of sidebar.data?.unread ?? []) {
      if (accessible.has(workspaceId)) unread.add(id);
    }
    for (const [id, view] of Object.entries(state.views)) {
      if (!view?.connected || !view.snapshot) continue;
      const { workspaceId, state: live } = view.snapshot;
      if (live.unread === false) unread.delete(id);
      else if (live.unread && (workspaceId === null || accessible.has(workspaceId))) unread.add(id);
    }
    return unread.size;
  });

  const update = useRef(Promise.resolve());
  useEffect(() => {
    if (!native || loading) return;
    let cancelled = false;
    update.current = update.current
      .then(async () => {
        if (!cancelled)
          await native.invoke("plugin:window|set_badge_count", { value: count || null });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [count, loading, native]);
};

import { useTranslation } from "react-i18next";

import type { Project, SessionSummary } from "../../../shared/protocol";
import { useSidebarSessions } from "../../hooks/useProjectSessions";
import { ErrorNotice } from "../ui/ErrorNotice";
import { SidebarSessionSection } from "./SidebarSessionSection";
import "./PinnedSessions.css";
import "./SessionList.css";

export const PinnedSessions = ({ projects }: { projects: Project[] }) => {
  const { t } = useTranslation();
  const { global, sidebar, accessible } = useSidebarSessions(projects);
  const sessions: SessionSummary[] = [
    ...(global.data ?? []).filter((session) => session.workspaceId === null),
    ...(sidebar.data?.pinned ?? []).filter(
      (session) => session.workspaceId !== null && accessible.has(session.workspaceId),
    ),
  ]
    .filter((session) => session.pinnedAt && !session.archived && session.userMessageCount > 0)
    .sort((a, b) => b.pinnedAt!.localeCompare(a.pinnedAt!) || b.id.localeCompare(a.id));
  const error =
    global.error ?? sidebar.error ?? (sidebar.data?.partial && t("partialProjectChats"));

  if (!sessions.length) return <ErrorNotice error={error} />;

  return (
    <SidebarSessionSection title={t("pinnedSessions")} kind="pinned" sessions={sessions}>
      <ErrorNotice error={error} />
    </SidebarSessionSection>
  );
};

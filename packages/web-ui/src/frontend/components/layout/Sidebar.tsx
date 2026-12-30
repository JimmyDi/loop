import { type ReactNode, Suspense, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { flushSync } from "react-dom";

import {
  HeadlessBrowserSessions,
  useHeadlessBrowserSessions,
} from "../../hooks/useHeadlessBrowserSessions";
import { hasDesktopBrowser } from "../../lib/desktop-browser";
import { isRemoteClient } from "../../lib/remote-session";
import { useManualScheduleSessions } from "../../hooks/useManualScheduleSessions";
import { useProjectDrag } from "../../hooks/useProjectDrag";
import { useProjectOrder } from "../../hooks/useProjectOrder";
import { useProjectSessions } from "../../hooks/useProjectSessions";
import { SidebarSessionSection } from "../projects/SidebarSessionSection";
import { useProjects } from "../../hooks/useProjects";
import { useSidebarClipping } from "../../hooks/useSidebarClipping";
import { preserveSidebarScroll } from "../../lib/scroll-sidebar-section";
import { useWorkspace } from "../../state/workspace-store";
import { AddProjectDialog } from "../../lib/lazy-add-project-dialog";
import { ProjectItem } from "../projects/ProjectItem";
import { PinnedSessions } from "../projects/PinnedSessions";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import { NewTaskButton } from "./NewTaskButton";
import { SidebarUtilities } from "./SidebarUtilities";
import "./Sidebar.css";

export const Sidebar = ({ footer }: { footer?: ReactNode }) => {
  const { t } = useTranslation();
  const { projects } = useProjects();
  const desktop = hasDesktopBrowser();
  const browserSessions = useHeadlessBrowserSessions(desktop);
  const chats = useProjectSessions(null, true).sessions;
  const [visibleProjects, setVisibleProjects] = useState(5);
  const projectsId = useId();
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const { ordered, move } = useProjectOrder(projects.data);
  const shown = ordered.slice(0, visibleProjects);
  const bindProjectDrag = useProjectDrag(projectsExpanded ? shown : [], move);
  const [adding, setAdding] = useState(false);
  const [addedProjectId, setAddedProjectId] = useState<string>();
  const projectList = useRef<HTMLDivElement>(null);
  const scroll = useSidebarClipping();
  const toggle = useWorkspace((state) => state.toggleSidebar);
  const submissions = useManualScheduleSessions();
  const latest = submissions[0];
  const revealed = useRef<string>(undefined);
  useEffect(() => {
    if (!latest || revealed.current === latest.requestId) return;
    const index = ordered.findIndex((project) => project.id === latest.projectId);
    if (index < 0) return;
    revealed.current = latest.requestId;
    setProjectsExpanded(true);
    setVisibleProjects((count) => Math.max(count, index + 1));
  }, [latest, ordered]);
  const activateProjects = (heading: HTMLElement) => {
    preserveSidebarScroll(heading, () => flushSync(() => setProjectsExpanded((value) => !value)));
  };

  useEffect(() => {
    if (adding || !projectsExpanded || !addedProjectId) return;

    const item = Array.from(projectList.current?.children ?? []).find(
      (item) => item.getAttribute("data-project-id") === addedProjectId,
    );
    if (!item) return;
    item.querySelector<HTMLButtonElement>(".project-toggle")?.focus({ preventScroll: true });
    item.scrollIntoView({ block: "nearest" });
    setAddedProjectId(undefined);
  }, [adding, projectsExpanded, addedProjectId, projects.data]);

  const sidebar = (
    <aside className="sidebar" aria-label={t("projects")}>
      <div className="sidebar-brand">
        <strong>Loop</strong>
        <ActionButton
          className="sidebar-close ghost"
          aria-label={t("closeSidebar")}
          onClick={() => toggle(false)}
        >
          ×
        </ActionButton>
      </div>
      <NewTaskButton projects={projects.data ?? []} />
      <SidebarUtilities />
      <div className="sidebar-scroll" ref={scroll}>
        <PinnedSessions projects={projects.data ?? []} />
        <SidebarSessionSection
          title={t("chats")}
          kind="chats"
          sessions={(chats.data ?? []).filter(
            (session) => session.workspaceId === null && !session.pinnedAt,
          )}
        >
          <ErrorNotice error={chats.error} />
        </SidebarSessionSection>
        <div className="sidebar-heading">
          <button
            type="button"
            className="sidebar-projects-label"
            aria-expanded={projectsExpanded}
            aria-controls={projectsId}
            onClick={(event) => activateProjects(event.currentTarget.parentElement!)}
          >
            {t("projects")}
          </button>
          {!isRemoteClient() && (
            <ActionButton
              className="icon ghost"
              aria-label={t("addProject")}
              onClick={() => setAdding(true)}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 4v16M4 12h16" />
              </svg>
            </ActionButton>
          )}
          <button
            type="button"
            className="sidebar-projects-toggle"
            aria-label={t("toggleProjects")}
            aria-expanded={projectsExpanded}
            aria-controls={projectsId}
            onClick={(event) => activateProjects(event.currentTarget.parentElement!)}
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d={projectsExpanded ? "m4 6 4 4 4-4" : "m6 4 4 4-4 4"} />
            </svg>
          </button>
        </div>
        <div
          className="sidebar-projects"
          id={projectsId}
          ref={projectList}
          hidden={!projectsExpanded}
        >
          {projects.isPending && <p>{t("loading")}</p>}
          <ErrorNotice error={projects.error} />
          {shown.map((project, index) => (
            <ProjectItem
              key={project.id}
              project={project}
              pending={submissions.filter((item) => item.projectId === project.id)}
              drag={bindProjectDrag(project.id, index)}
            />
          ))}
          {(projects.data?.length ?? 0) > visibleProjects && (
            <ActionButton
              className="session-show-more ghost"
              onClick={() => setVisibleProjects((count) => count + 10)}
            >
              {t("showMoreProjects")}
            </ActionButton>
          )}
          {projects.data?.length === 0 && !isRemoteClient() && (
            <ActionButton className="sidebar-empty" onClick={() => setAdding(true)}>
              {t("noProjects")}
            </ActionButton>
          )}
        </div>
      </div>
      {footer}
      {adding && (
        <Suspense fallback={null}>
          <AddProjectDialog
            onAdded={(project) => {
              useWorkspace.getState().expand(project.id, true);
              setProjectsExpanded(true);
              setVisibleProjects(Number.MAX_SAFE_INTEGER);
              setAddedProjectId(project.id);
            }}
            onClose={() => setAdding(false)}
          />
        </Suspense>
      )}
    </aside>
  );
  return (
    <HeadlessBrowserSessions.Provider value={desktop ? (browserSessions.data ?? []) : []}>
      {sidebar}
    </HeadlessBrowserSessions.Provider>
  );
};

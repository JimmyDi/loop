import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { artifactIcon } from "../../lib/artifact-icon";
import { knowledgeIcon } from "../../lib/knowledge-icon";
import { isRemoteClient } from "../../lib/remote-session";
import { useWorkspace } from "../../state/workspace-store";
import { ActionButton } from "../ui/ActionButton";
import "./SidebarUtilities.css";

export const SidebarUtilities = () => {
  const { t } = useTranslation();
  const automation = useWorkspace((state) => state.automation);
  const artifactsOpen = useWorkspace((state) => state.artifactsOpen);
  const knowledge = useWorkspace((state) => state.knowledgeOpen);
  useEffect(() => {
    if (isRemoteClient()) return;
    const link = () => {
      if (window.location.hash.startsWith("#knowledge="))
        useWorkspace.getState().showKnowledge(true);
    };
    link();
    window.addEventListener("hashchange", link);
    return () => window.removeEventListener("hashchange", link);
  }, []);
  if (isRemoteClient()) return null;
  return (
    <>
      {
        <div className="sidebar-new-task sidebar-utility">
          <ActionButton
            className="ghost"
            aria-current={automation ? "page" : undefined}
            onClick={() => useWorkspace.getState().showAutomation(true)}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M12 6v6l4 2" />
            </svg>
            Automation
          </ActionButton>
        </div>
      }
      {
        <div className="sidebar-new-task sidebar-utility">
          <ActionButton
            className="ghost"
            aria-current={artifactsOpen ? "page" : undefined}
            onClick={() => useWorkspace.getState().showArtifacts()}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d={artifactIcon} />
            </svg>
            {t("artifacts.title")}
          </ActionButton>
        </div>
      }
      <div className="sidebar-new-task sidebar-utility">
        <ActionButton
          className="ghost"
          aria-current={knowledge ? "page" : undefined}
          onClick={() => useWorkspace.getState().showKnowledge(true)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={knowledgeIcon} />
          </svg>
          {t("libraryTitle")}
        </ActionButton>
      </div>
    </>
  );
};

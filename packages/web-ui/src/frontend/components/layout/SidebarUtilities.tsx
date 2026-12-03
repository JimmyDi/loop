import { useTranslation } from "react-i18next";

import { isRemoteClient } from "../../lib/remote-session";
import { useWorkspace } from "../../state/workspace-store";
import { ActionButton } from "../ui/ActionButton";
import "./SidebarUtilities.css";

export const SidebarUtilities = () => {
  const { t } = useTranslation();
  const automation = useWorkspace((state) => state.automation);
  const artifactsOpen = useWorkspace((state) => state.artifactsOpen);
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
              <rect x="3" y="4" width="18" height="5" rx="1" />
              <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9m-9 4h4" />
            </svg>
            {t("artifacts.title")}
          </ActionButton>
        </div>
      }
    </>
  );
};

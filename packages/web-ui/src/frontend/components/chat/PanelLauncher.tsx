import { useTranslation } from "react-i18next";

import { hasDesktopTerminal } from "../../lib/desktop-terminal";
import { isRemoteClient } from "../../lib/remote-session";
import type { PanelTab } from "../../state/panel-tabs-store";
import { ActionButton } from "../ui/ActionButton";
import { PanelSearch } from "./PanelSearch";
import "./PanelLauncher.css";

export const PanelLauncher = ({
  sessionId,
  visible,
  onOpen,
}: {
  sessionId: string;
  visible: boolean;
  onOpen(tab: PanelTab): void;
}) => {
  const { t } = useTranslation();
  return (
    <div className="panel-launcher">
      <PanelSearch sessionId={sessionId} visible={visible} onOpen={onOpen} />
      <h2 className="panel-launcher-heading">{t("panelLauncherOpen")}</h2>
      <ActionButton
        className="panel-launcher-card ghost"
        onClick={() =>
          onOpen({
            id: "workspace:files",
            title: t("projectFiles.title"),
            content: { kind: "project-files" },
          })
        }
      >
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden="true"
        >
          <path d="M3 19V6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z" />
        </svg>
        <span>{t("projectFiles.title")}</span>
      </ActionButton>
      <ActionButton
        className="panel-launcher-card ghost"
        onClick={() =>
          onOpen({
            id: "workspace:changes",
            title: t("projectChanges.title"),
            content: { kind: "project-changes" },
          })
        }
      >
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <rect x="5" y="3" width="14" height="18" rx="2" />
          <path d="M9 8h6m-3-3v6m-3 5h6" />
        </svg>
        <span>{t("projectChanges.title")}</span>
      </ActionButton>
      {hasDesktopTerminal() && !isRemoteClient() && (
        <ActionButton
          className="panel-launcher-card ghost"
          onClick={() =>
            onOpen({
              id: crypto.randomUUID(),
              title: t("terminal.title"),
              content: { kind: "terminal" },
            })
          }
        >
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="m7 8 3 3-3 3m6 0h4" />
          </svg>
          <span>{t("terminal.title")}</span>
        </ActionButton>
      )}
    </div>
  );
};

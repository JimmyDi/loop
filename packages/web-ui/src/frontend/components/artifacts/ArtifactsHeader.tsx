import { useTranslation } from "react-i18next";

import { useWorkspace } from "../../state/workspace-store";
import { ActionButton } from "../ui/ActionButton";
import { SessionHeader } from "../layout/SessionHeader";
import { PanelTabs } from "../chat/PanelTabs";
import type { usePanelTabs } from "../../hooks/usePanelTabs";
import "./ArtifactsHeader.css";

export const ArtifactsHeader = ({ panel }: { panel?: ReturnType<typeof usePanelTabs> }) => {
  const { t } = useTranslation();
  return (
    <SessionHeader
      className="artifacts-header"
      panel={panel?.tabs.length ? panel : undefined}
      tabs={
        panel && (
          <PanelTabs
            tabs={panel.tabs}
            active={panel.active}
            select={panel.select}
            closeTabs={panel.closeTabs}
          />
        )
      }
      leading={
        <>
          <ActionButton
            className="icon ghost artifacts-back"
            aria-label={t("automationBack")}
            title={t("automationBack")}
            onClick={() => useWorkspace.getState().hideArtifacts()}
          >
            <svg
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
              aria-hidden="true"
            >
              <path d="M20 12H4m7-7-7 7 7 7" />
            </svg>
          </ActionButton>
          <h1>{t("artifacts.title")}</h1>
        </>
      }
    />
  );
};

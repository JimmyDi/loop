import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { usePanelTabs } from "../../hooks/usePanelTabs";
import { PanelTabs } from "../chat/PanelTabs";
import { ActionButton } from "../ui/ActionButton";
import { SessionHeader } from "./SessionHeader";
import "./LibraryHeader.css";

type LibraryHeaderProps = {
  title: string;
  onBack: () => void;
  panel?: ReturnType<typeof usePanelTabs>;
  trailing?: ReactNode;
};

export const LibraryHeader = ({ title, onBack, panel, trailing }: LibraryHeaderProps) => {
  const { t } = useTranslation();
  return (
    <SessionHeader
      className="library-header"
      trailing={trailing}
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
            className="icon ghost library-back"
            aria-label={t("automationBack")}
            title={t("automationBack")}
            onClick={onBack}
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
          <h1>{title}</h1>
        </>
      }
    />
  );
};

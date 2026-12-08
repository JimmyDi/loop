import { useTranslation } from "react-i18next";

import { ActionButton } from "../ui/ActionButton";
import "./PanelLauncher.css";

export const PanelLauncher = ({ openFiles }: { openFiles(): void }) => {
  const { t } = useTranslation();
  return (
    <div className="panel-launcher">
      <h2 className="panel-launcher-heading">{t("panelLauncherOpen")}</h2>
      <ActionButton className="panel-launcher-card ghost" onClick={openFiles}>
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
    </div>
  );
};

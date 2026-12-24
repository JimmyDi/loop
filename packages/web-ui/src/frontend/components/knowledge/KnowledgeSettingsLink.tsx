import { useTranslation } from "react-i18next";

import { knowledgeModelsReady, type ModelStatus } from "../../../shared/knowledge";
import { useSettings } from "../../state/settings-store";
import "../../i18n/library";
import "./KnowledgeSettingsLink.css";

export const KnowledgeSettingsLink = ({ status }: { status?: ModelStatus }) => {
  const { t } = useTranslation();
  const open = useSettings((state) => state.open);
  if (!status || knowledgeModelsReady(status)) return null;

  return (
    <button
      type="button"
      className="knowledge-settings-link"
      aria-haspopup="dialog"
      onClick={() => open("knowledge")}
    >
      {(status.phase === "idle" || status.phase === "error") && (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 7v6m0 4h.01" />
        </svg>
      )}
      <span>{t(status.phase === "idle" ? "library.setupLink" : "library.manageLink")}</span>
    </button>
  );
};

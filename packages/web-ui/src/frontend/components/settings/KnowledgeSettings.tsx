import { useTranslation } from "react-i18next";
import { useKnowledgeModels } from "../../hooks/useKnowledgeModels";
import { KnowledgeModelSteps } from "./KnowledgeModelSteps";
import "./KnowledgeSettings.css";

const busy = (models: ReturnType<typeof useKnowledgeModels>) =>
  models.mutation.isPending || models.query.data?.phase === "installing";

export const KnowledgeSettings = () => {
  const search = useKnowledgeModels();
  const ocr = useKnowledgeModels(true);
  const { t } = useTranslation();
  return (
    <div className="voice-settings knowledge-settings">
      <h3 className="settings-section-title">{t("libraryTitle")}</h3>
      <p>{t("knowledgeSettings.privacy")}</p>
      <ol className="voice-setup-steps" aria-label={t("knowledgeSettings.steps")}>
        <KnowledgeModelSteps models={search} locked={busy(ocr)}>
          <KnowledgeModelSteps ocr models={ocr} locked={busy(search)} />
        </KnowledgeModelSteps>
      </ol>
    </div>
  );
};

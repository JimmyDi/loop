import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { UploadFiles } from "./UploadFiles";
import { uploadSummary } from "./uploadSummary";
import { useSettings } from "../../state/settings-store";
import { Modal } from "../ui/Modal";
import type { UploadBatch } from "./upload";
import "./UploadDialog.css";

export const UploadDialog = ({
  batch,
  describe,
  retry,
  close,
}: {
  batch: UploadBatch;
  retry?: (file: File) => void;
  describe: (error: unknown) => string;
  close: () => void;
}) => {
  const { t } = useTranslation();
  const { phase, entries, cancel } = batch;
  const done = phase === "done";
  const stopping = phase === "cancelling";
  const failed = phase === "rollbackFailed";
  const result = useMemo(() => (done ? uploadSummary(entries) : undefined), [done, entries]);
  const pendingTitle = stopping || failed ? "library.cancelling" : "library.processing";
  const title = t(done ? "library.processed" : pendingTitle);
  return (
    <Modal
      className="library-dialog knowledge-processing"
      title={title}
      closeDisabled={!done}
      onClose={close}
    >
      {!done && !failed && <div role="progressbar" aria-label={title} className="import-track" />}
      <UploadFiles entries={entries} done={done} describe={describe} retry={retry} />
      {failed && <div role="alert">{t("library.rollbackFailed")}</div>}
      <footer>
        {result && (
          <div className="import-summary" role="status">
            <span>{t("library.importedCount", { count: result.imported })}</span>
            {result.indexing > 0 && (
              <span className="import-failures">
                {t("diag.indexFailures", { count: result.indexing })}
              </span>
            )}
            {result.failures > 0 && (
              <span className="import-failures">
                {t("library.failedCount", { count: result.failures })}
              </span>
            )}
          </div>
        )}
        {result?.setup && (
          <button
            type="button"
            onClick={() => {
              close();
              useSettings.getState().open("knowledge");
            }}
          >
            {t("library.ocrSetup")}
          </button>
        )}
        <button
          type="button"
          className={done ? "primary" : undefined}
          disabled={stopping}
          onClick={done ? close : cancel}
        >
          {done ? t("library.accept") : failed ? t("library.retryRollback") : t("cancel")}
        </button>
      </footer>
    </Modal>
  );
};

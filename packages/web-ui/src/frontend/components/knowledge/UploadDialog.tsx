import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { treeWindow } from "../../hooks/useVirtualTree";
import { ApiError } from "../../lib/api";
import { useSettings } from "../../state/settings-store";
import { SetupStepMarker } from "../ui/SetupStepMarker";
import { Modal } from "../ui/Modal";
import type { UploadBatch } from "./upload";
import "./UploadDialog.css";

const rowHeight = 36;
const viewportHeight = 5 * rowHeight;

export const UploadDialog = ({
  batch,
  describe,
  close,
}: {
  batch: UploadBatch;
  describe: (error: unknown) => string;
  close: () => void;
}) => {
  const { t } = useTranslation();
  const { phase, entries, cancel } = batch;
  const done = phase === "done";
  const stopping = phase === "cancelling";
  const failed = phase === "rollbackFailed";
  const [top, setTop] = useState(0);
  const { start, end } = treeWindow(entries.length, top, viewportHeight, rowHeight, 2);
  const result = useMemo(() => {
    if (!done) return;
    let imported = 0;
    let failures = 0;
    let setup = false;
    for (const { state, error } of entries) {
      if (state === "success") imported++;
      if (state !== "failed") continue;
      failures++;
      if (
        error instanceof ApiError &&
        ["knowledge_ocr_required", "knowledge_ocr_failed"].includes(error.code)
      )
        setup = true;
    }
    return { imported, failures, setup };
  }, [done, entries]);
  const title = done
    ? t("library.processed")
    : stopping || failed
      ? t("library.cancelling")
      : t("library.processing");
  return (
    <Modal
      className="library-dialog knowledge-processing"
      title={title}
      closeDisabled={!done}
      onClose={close}
    >
      {!done && !failed && <div role="progressbar" aria-label={title} className="import-track" />}
      <div
        className="import-files"
        style={{ maxHeight: viewportHeight }}
        onScroll={(event) => {
          setTop(Math.max(0, event.currentTarget.scrollTop));
        }}
      >
        <ul
          style={{
            paddingTop: start * rowHeight,
            paddingBottom: (entries.length - end) * rowHeight,
          }}
        >
          {entries.slice(start, end).map(({ name, state, error, progress }, offset) => {
            const i = start + offset;
            const label = {
              success: "imported",
              active: "processing",
              failed: "importFailed",
              waiting: "queued",
            }[state];
            return (
              <li
                key={i}
                aria-posinset={i + 1}
                aria-setsize={entries.length}
                style={{ height: rowHeight }}
                data-state={state}
              >
                <SetupStepMarker
                  label={t("library." + label)}
                  complete={state === "success"}
                  failed={state === "failed"}
                  loading={state === "active"}
                />
                <bdi title={name}>{name}</bdi>
                {state === "active" && progress && (
                  <span className="import-progress">
                    {t("library.scanProgress", { ...progress })}
                  </span>
                )}
                {state === "failed" && <span className="import-error">{describe(error)}</span>}
              </li>
            );
          })}
        </ul>
      </div>
      {failed && <div role="alert">{t("library.rollbackFailed")}</div>}
      <footer>
        {result && (
          <div className="import-summary" role="status">
            <span>{t("library.importedCount", { count: result.imported })}</span>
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

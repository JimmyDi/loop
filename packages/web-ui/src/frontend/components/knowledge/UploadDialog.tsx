import { useEffect, useRef, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { treeWindow } from "../../hooks/useVirtualTree";
import { uploadSummary } from "./uploadSummary";
import { useSettings } from "../../state/settings-store";
import { DiagnosticDetails } from "../ui/DiagnosticDetails";
import { SetupStepMarker } from "../ui/SetupStepMarker";
import { Modal } from "../ui/Modal";
import type { UploadBatch } from "./upload";
import "./UploadDialog.css";

const rowHeight = 36;
const viewportHeight = 5 * rowHeight;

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
  const [top, setTop] = useState(0);
  const { start, end } = treeWindow(entries.length, top, viewportHeight, rowHeight, 2);
  const result = useMemo(() => (done ? uploadSummary(entries) : undefined), [done, entries]);
  const failures = done ? entries.filter((entry) => entry.diagnostic) : [];
  const [selected, select] = useState<string>();
  const active = failures.find((entry) => entry.diagnostic?.traceId === selected) ?? failures[0];
  const record = active?.diagnostic;
  const focus = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (done) focus.current?.focus();
    else select(undefined);
  }, [done, record?.traceId]);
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
        onScroll={(event) => setTop(Math.max(0, event.currentTarget.scrollTop))}
      >
        <ul
          style={{
            paddingTop: start * rowHeight,
            paddingBottom: (entries.length - end) * rowHeight,
          }}
        >
          {entries
            .slice(start, end)
            .map(({ name, state, error, progress, diagnostic, retryIndex }, offset) => {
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
                  {done && diagnostic ? (
                    <button
                      type="button"
                      className="failed-file"
                      onClick={() => {
                        select(diagnostic.traceId);
                        focus.current?.focus();
                      }}
                    >
                      <bdi title={name}>{name}</bdi>
                    </button>
                  ) : (
                    <bdi title={name}>{name}</bdi>
                  )}
                  {state === "active" && progress && (
                    <span className="import-progress">
                      {t("library.scanProgress", { ...progress })}
                    </span>
                  )}
                  {state === "failed" && (
                    <span className="import-error">
                      {retryIndex
                        ? t("diag.index")
                        : diagnostic && error instanceof Error && error.message === "format"
                          ? t(["diag." + diagnostic.code, "diag." + diagnostic.stage, "diag.other"])
                          : describe(error)}
                    </span>
                  )}
                </li>
              );
            })}
        </ul>
      </div>
      {failed && <div role="alert">{t("library.rollbackFailed")}</div>}
      {record && (
        <div ref={focus} tabIndex={-1} className="failure-detail">
          {failures.length > 1 && (
            <select
              aria-label={t("diag.file")}
              value={record.traceId}
              onChange={(event) => select(event.target.value)}
            >
              {failures.map((entry, i) => (
                <option value={entry.diagnostic?.traceId} key={entry.diagnostic?.traceId}>
                  {i + 1}. {entry.name}
                </option>
              ))}
            </select>
          )}
          <p role="alert">
            {t(["diag." + record.code, "diag." + record.stage, "diag.other"])} ({record.code})
          </p>
          <DiagnosticDetails
            key={record.traceId + record.revision}
            record={record}
            documentId={active.retryIndex ? active.id : undefined}
          />
          {(active.retryIndex || active.file) && (
            <button
              type="button"
              disabled={!active.retryIndex && !retry}
              onClick={active.retryIndex ?? (() => active.file && retry?.(active.file))}
            >
              {t("retry")}
            </button>
          )}
        </div>
      )}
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

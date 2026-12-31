import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { type Diagnostic, fresh } from "../../../shared/diagnostics";
import { useVirtualRows } from "../../hooks/useVirtualRows";
import { wasCleared, watchDiagnosticClear } from "../../lib/diagnosticCheck";
import { resourceActionIcons } from "../settings/resource-action-icons";
import { ActionButton } from "../ui/ActionButton";
import { DiagnosticDetails } from "../ui/DiagnosticDetails";
import { SetupStepMarker } from "../ui/SetupStepMarker";
import type { UploadBatch } from "./upload";
import "./UploadFiles.css";

const rowHeight = 36;
const labels = {
  success: "imported",
  active: "processing",
  failed: "importFailed",
  waiting: "queued",
};

type Entry = UploadBatch["entries"][number];

export const UploadFiles = ({
  entries,
  done,
  describe,
  retry,
}: {
  entries: Entry[];
  done: boolean;
  describe: (error: unknown) => string;
  retry?: (file: File) => void;
}) => {
  const { t } = useTranslation();
  const panel = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [selected, select] = useState<{ index: number; entry: Entry }>();
  const [invalid, setInvalid] = useState<ReadonlySet<Diagnostic>>(() => new Set());
  const open = done && selected && entries[selected.index] === selected.entry ? selected.index : -1;
  const keys = useMemo(
    () => Array.from({ length: entries.length }, (_, i) => String(i)),
    [entries.length],
  );
  // Measure short batches in full so wrapped errors do not move the scroll target.
  const pinned = keys.length <= 20 ? keys.map((_, index) => index) : [open];
  const { indices, offsets, measure } = useVirtualRows(keys, viewport, pinned, list, {
    estimate: rowHeight,
    overscan: rowHeight * 2,
  });
  useEffect(
    () =>
      watchDiagnosticClear(
        () => entries.flatMap((entry) => entry.diagnostic ?? []),
        () => setInvalid(new Set()),
      ),
    [entries],
  );
  useLayoutEffect(() => {
    if (open >= 0)
      list.current
        ?.querySelector('button[aria-expanded="true"]')
        ?.closest("li")
        ?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  const errorLabel = ({ error, retryIndex, diagnostic }: Entry) => {
    const reason = retryIndex ? t("diag.index") : describe(error);
    if (!diagnostic) return reason;
    if (
      retryIndex ||
      !reason ||
      reason === t("library.failed") ||
      (error instanceof Error && error.message === "format")
    )
      return t(["diag." + diagnostic.code, "diag." + diagnostic.stage, "diag.other"]);
    return reason;
  };
  const end = (indices.at(-1) ?? -1) + 1;
  return (
    <div
      className="import-files"
      ref={viewport}
      tabIndex={-1}
      style={{ maxHeight: open < 0 ? rowHeight * 5 : undefined }}
    >
      <ul ref={list} style={{ paddingBottom: offsets.at(-1)! - offsets[end]! }}>
        {indices.map((index, position) => {
          const entry = entries[index]!;
          const { name, state, diagnostic, progress, file, retryIndex } = entry;
          const previous = position ? indices[position - 1]! + 1 : 0;
          const expanded = open === index;
          const unavailable = diagnostic
            ? !fresh(diagnostic) || wasCleared(diagnostic) || invalid.has(diagnostic)
            : entry.error instanceof Error && entry.error.message === "expired";
          const summary = (
            <>
              <SetupStepMarker
                label={t("library." + labels[state])}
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
              {state === "failed" && (
                <span className="import-error">
                  {unavailable ? t("diag.unavailable") : errorLabel(entry)}
                </span>
              )}
            </>
          );
          return (
            <li
              key={keys[index]}
              ref={(node) => measure(keys[index]!, node)}
              data-row-key={keys[index]}
              aria-posinset={index + 1}
              aria-setsize={entries.length}
              data-state={state}
              style={{ minHeight: rowHeight, marginTop: offsets[index]! - offsets[previous]! }}
            >
              {done && state === "failed" && (diagnostic || unavailable) ? (
                <button
                  type="button"
                  className="import-row"
                  aria-expanded={expanded}
                  aria-controls={expanded ? panel : undefined}
                  onClick={() => select(expanded ? undefined : { index, entry })}
                >
                  {summary}
                  <svg className="import-chevron" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              ) : (
                <div className="import-row">{summary}</div>
              )}
              {expanded && (
                <div id={panel} className="import-report">
                  {(retryIndex || file) && (
                    <ActionButton
                      className="ghost import-retry"
                      disabled={!retryIndex && !retry}
                      onClick={retryIndex ?? (() => file && retry?.(file))}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d={resourceActionIcons.retry} />
                      </svg>
                      {t("retry")}
                    </ActionButton>
                  )}
                  {diagnostic && !unavailable ? (
                    <DiagnosticDetails
                      key="report"
                      record={diagnostic}
                      documentId={retryIndex ? entry.id : undefined}
                      onExpired={() => setInvalid((old) => new Set(old).add(diagnostic))}
                    />
                  ) : (
                    <DiagnosticDetails
                      key="summary"
                      summary={[
                        [t("diag.module"), t("diag.knowledge")],
                        [t("diag.status"), t("diag.failed")],
                        [t("diagnostics"), t("diag.unavailable")],
                        [
                          t("diag.nextStep"),
                          t(retryIndex ? "diag.retryIndex" : "diag.retryImport"),
                        ],
                      ]}
                    />
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

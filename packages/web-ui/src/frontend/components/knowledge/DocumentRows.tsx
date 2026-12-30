import { Fragment, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import { artifactType } from "../../../shared/artifacts";
import type { LibraryDocument } from "../../../shared/knowledge";
import { useVirtualRows } from "../../hooks/useVirtualRows";
import { FileTypeIcon } from "../ui/FileTypeIcon";
import type { useLibrary } from "./useLibrary";
import "./DocumentRows.css";

const size = (n: number) => {
  if (n < 1024) return n + " B";
  return n < 1048576 ? (n / 1024).toFixed(2) + " KB" : (n / 1048576).toFixed(2) + " MB";
};

// A fixed colSpan would recreate columns hidden by the narrow layout.
const spacer = (height: number) => height > 0 && <tr aria-hidden="true" style={{ height }} />;

export const DocumentRows = ({
  library,
  viewport,
  show,
}: {
  library: ReturnType<typeof useLibrary>;
  viewport: RefObject<HTMLDivElement | null>;
  show: (doc: LibraryDocument, x: number, y: number) => void;
}) => {
  const { t, i18n } = useTranslation();
  const { selected, rows, setChecked, start, retryIndex } = library;
  const body = useRef<HTMLTableSectionElement>(null);
  const keys = useMemo(() => rows.map((doc) => doc.id), [rows]);
  useLayoutEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [viewport]);
  const virtual = useVirtualRows(keys, viewport, [], body, { estimate: 60, overscan: 180 });
  const format = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language, {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }),
    [i18n.language],
  );
  return (
    <tbody ref={body} inert={library.loading}>
      {virtual.indices.map((index, position) => {
        const doc = rows[index]!;
        const checked = selected.includes(doc.id);
        const previous = position ? virtual.indices[position - 1]! + 1 : 0;
        return (
          <Fragment key={doc.id}>
            {spacer(virtual.offsets[index]! - virtual.offsets[previous]!)}
            <tr
              data-row-key={doc.id}
              aria-rowindex={index + 2}
              ref={(node) => virtual.measure(doc.id, node)}
              data-checked={checked}
              onContextMenu={(e) => {
                e.preventDefault();
                show(doc, e.clientX, e.clientY);
              }}
            >
              <td>
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={doc.name}
                  onChange={() =>
                    setChecked(
                      checked ? selected.filter((id) => id !== doc.id) : [...selected, doc.id],
                    )
                  }
                />
              </td>
              <td>
                <div className="knowledge-name">
                  <FileTypeIcon
                    type={/\.docx?$/i.test(doc.name) ? "word" : artifactType(doc.name)}
                  />
                  <button type="button" title={doc.name} onClick={() => start("open", [doc.id])}>
                    {doc.name}
                  </button>
                  <button
                    className="knowledge-quick"
                    type="button"
                    aria-label={t("library.addToNewTask")}
                    data-tip={t(
                      !library.modelsReady
                        ? "library.modelsRequired"
                        : doc.ready
                          ? "library.addToNewTask"
                          : "library.notReady",
                    )}
                    disabled={!library.canAddToTask([doc.id])}
                    onClick={() => library.addToNewTask([doc.id])}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M20 10a8.5 8.5 0 1 0-15 7L3 21l5-2q2 1 4 1m6-6v8m-4-4h8" />
                    </svg>
                  </button>
                </div>
              </td>
              <td>
                {doc.embedding?.failed ? (
                  <div className="index-failure">
                    <button
                      type="button"
                      disabled={library.loading || library.busy}
                      onClick={(event) => {
                        event.currentTarget.focus();
                        void library.openDiagnostic(doc);
                      }}
                    >
                      {t("diag.details")}
                    </button>
                    <button type="button" onClick={() => retryIndex(doc.id)}>
                      {t("library.vectorFailed")}
                    </button>
                  </div>
                ) : doc.embedding ? (
                  t("library.vectorProgress", doc.embedding)
                ) : (
                  t(doc.ready ? "library.ready" : "library.waiting")
                )}
              </td>
              <td>{format.format(doc.created)}</td>
              <td>{size(doc.size)}</td>
              <td>
                <button
                  type="button"
                  title={t("library.more")}
                  aria-label={t("library.more")}
                  aria-haspopup="menu"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    show(doc, rect.right - 180, rect.bottom);
                  }}
                >
                  •••
                </button>
              </td>
            </tr>
          </Fragment>
        );
      })}
      {spacer(virtual.offsets.at(-1)! - virtual.offsets[(virtual.indices.at(-1) ?? -1) + 1]!)}
    </tbody>
  );
};

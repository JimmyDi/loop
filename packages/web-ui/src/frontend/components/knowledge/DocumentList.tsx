import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { LibraryDocument } from "../../../shared/knowledge";
import { useColumnWidths } from "../../hooks/useColumnWidths";
import { knowledgeIcon } from "../../lib/knowledge-icon";
import type { useLibrary } from "./useLibrary";
import { DocumentRows } from "./DocumentRows";
import "./DocumentList.css";

const columns = {
  name: { initial: 272, min: 140, max: 720 },
  status: { initial: 120, min: 96, max: 320 },
  created: { initial: 128, min: 96, max: 280 },
  size: { initial: 90, min: 72, max: 220 },
};

const actions = ["open", "copy", "rename", "remove"] as const;

export const DocumentList = ({ library: lib }: { library: ReturnType<typeof useLibrary> }) => {
  const { t } = useTranslation();
  const sizing = useColumnWidths(columns, "knowledgeColumnWidths", "knowledge");
  const [menu, setMenu] = useState<{ doc: LibraryDocument; x: number; y: number }>();
  const viewport = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const all = useRef<HTMLInputElement>(null);
  const { selected, rows, setChecked, start } = lib;
  const empty = !rows.length && !lib.loading && !lib.message;
  const searching = !!lib.query.trim();
  const showSetup = empty && !searching && !lib.modelsReady;
  const emptyLabel = lib.modelsReady ? "library.start" : "library.modelsRequired";
  const show = (doc: LibraryDocument, x: number, y: number) =>
    setMenu({
      doc,
      x: Math.max(8, Math.min(x, window.innerWidth - 192)),
      y: Math.max(8, Math.min(y, window.innerHeight - 196)),
    });
  useEffect(() => {
    if (all.current)
      all.current.indeterminate = selected.length > 0 && selected.length < rows.length;
  }, [selected.length, rows.length]);
  useEffect(() => {
    if (menu && !rows.some((row) => row.id === menu.doc.id)) setMenu(undefined);
  }, [menu, rows]);
  useEffect(() => {
    if (!menu) return;
    panel.current?.querySelector("button")?.focus();
    const outside = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) setMenu(undefined);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(undefined);
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    window.addEventListener("scroll", outside, true);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", outside, true);
    };
  }, [menu]);
  return (
    <>
      <div className="knowledge-viewport" ref={viewport} data-setup={showSetup || undefined}>
        <table
          style={sizing.style}
          aria-busy={lib.loading}
          aria-rowcount={rows.length + 1}
          className="knowledge-table"
          aria-label={t("libraryTitle")}
        >
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  ref={all}
                  aria-label={t("library.allPage")}
                  title={t("library.allPage")}
                  disabled={lib.loading || !rows.length}
                  checked={rows.length > 0 && selected.length === rows.length}
                  onChange={(e) => setChecked(e.target.checked ? rows.map((d) => d.id) : [])}
                />
              </th>
              {(Object.keys(columns) as (keyof typeof columns)[]).map((column) => {
                const label = t("library." + column);
                const sorted = column === "created";
                return (
                  <th
                    key={column}
                    aria-sort={sorted ? (lib.ascending ? "ascending" : "descending") : undefined}
                  >
                    {sorted ? (
                      <button type="button" onClick={() => lib.setAscending(!lib.ascending)}>
                        {label} {lib.ascending ? "↑" : "↓"}
                      </button>
                    ) : (
                      label
                    )}
                    <div
                      className="knowledge-resizer"
                      {...sizing.handle(column)}
                      aria-label={t("artifacts.resizeColumn", { column: label })}
                    />
                  </th>
                );
              })}
              <th aria-label={t("library.more")} />
            </tr>
          </thead>
          <DocumentRows key={lib.pageKey} viewport={viewport} library={lib} show={show} />
        </table>
        {empty && (
          <div className="knowledge-empty">
            {showSetup && (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={knowledgeIcon} />
              </svg>
            )}
            <strong>{t(searching ? "library.missing" : emptyLabel)}</strong>
            {lib.modelsReady && <p>{lib.format}</p>}
          </div>
        )}
      </div>
      {menu && (
        <div
          className="knowledge-menu"
          role="menu"
          ref={panel}
          style={{ left: menu.x, top: menu.y }}
          onBlur={(e) => {
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setMenu(undefined);
          }}
        >
          {actions.map((action) => (
            <button
              key={action}
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(undefined);
                start(action, [menu.doc.id], menu.doc.name);
              }}
            >
              {t("library." + action)}
            </button>
          ))}
        </div>
      )}
    </>
  );
};

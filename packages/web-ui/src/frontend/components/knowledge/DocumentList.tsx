import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { LibraryDocument } from "../../../shared/knowledge";
import type { useLibrary, LibraryAction } from "./useLibrary";
import "./DocumentList.css";

const size = (n: number) => {
  if (n < 1024) return n + " B";
  return n < 1048576 ? (n / 1024).toFixed(2) + " KB" : (n / 1048576).toFixed(2) + " MB";
};

export const DocumentList = ({ library: lib }: { library: ReturnType<typeof useLibrary> }) => {
  const { t, i18n } = useTranslation();
  const [menu, setMenu] = useState<{ doc: LibraryDocument; x: number; y: number }>();
  const panel = useRef<HTMLDivElement>(null);
  const all = useRef<HTMLInputElement>(null);
  const { selected, rows, recent, setChecked, start, manage } = lib;
  const removal = recent ? "forget" : "remove";
  const format = new Intl.DateTimeFormat(i18n.language, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const actions: LibraryAction[] = ["open", "copy", "rename", removal];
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
      <table className="knowledge-table">
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                ref={all}
                aria-label={t("library.all")}
                disabled={!rows.length}
                checked={rows.length > 0 && selected.length === rows.length}
                onChange={(e) => setChecked(e.target.checked ? rows.map((d) => d.id) : [])}
              />
            </th>
            <th>{t("library.name")}</th>
            <th>{t("library.status")}</th>
            <th aria-sort={lib.ascending ? "ascending" : "descending"}>
              <button type="button" onClick={() => lib.setAscending(!lib.ascending)}>
                {t(recent ? "library.viewed" : "library.created")} {lib.ascending ? "↑" : "↓"}
              </button>
            </th>
            <th>{t("library.size")}</th>
            <th aria-label={t("library.more")} />
          </tr>
        </thead>
        <tbody>
          {rows.map((doc) => {
            const checked = selected.includes(doc.id);
            return (
              <tr
                key={doc.id}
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
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M5 2h9l5 5v15H5z" fill="currentColor" stroke="currentColor" />
                      <path d="M14 2v6h5M9 12h6M9 16h5" stroke="white" />
                    </svg>
                    <button type="button" title={doc.name} onClick={() => start("open", [doc.id])}>
                      {doc.name}
                    </button>
                    <button
                      className="knowledge-quick"
                      type="button"
                      aria-label={t("library.attach")}
                      data-tip={t("library.attach")}
                      onClick={() => start("attach", [doc.id], doc.name)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M20 10a8.5 8.5 0 1 0-15 7L3 21l5-2q2 1 4 1m6-6v8m-4-4h8" />
                      </svg>
                    </button>
                  </div>
                </td>
                <td>
                  {doc.embedding?.failed ? (
                    <button type="button" onClick={() => manage("retryIndex", doc.id)}>
                      {t("library.vectorFailed")}
                    </button>
                  ) : doc.embedding ? (
                    t("library.vectorProgress", doc.embedding)
                  ) : (
                    t(doc.ready ? "library.ready" : "library.waiting")
                  )}
                </td>
                <td>{format.format(recent ? (doc.viewed ?? doc.created) : doc.created)}</td>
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
            );
          })}
        </tbody>
      </table>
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
      {selected.length > 0 && (
        <div className="knowledge-batch">
          <span>{t("library.selected", { count: selected.length })}</span>
          <button type="button" onClick={() => start("attach", selected)}>
            {t("library.attach")}
          </button>
          <button type="button" onClick={() => start(removal, selected)}>
            {t("library." + removal)}
          </button>
        </div>
      )}
    </>
  );
};

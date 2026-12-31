import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { knowledgeAccept } from "../../../shared/knowledge";
import { UploadDialog } from "./UploadDialog";
import { useWorkspace } from "../../state/workspace-store";
import { LibraryHeader } from "../layout/LibraryHeader";
import { useLibrary } from "./useLibrary";
import { DocumentList } from "./DocumentList";
import { KnowledgeSettingsLink } from "./KnowledgeSettingsLink";
import { DocumentDialog } from "./DocumentDialog";
import "../../i18n/library";
import "../ui/LibraryToolbar.css";
import "./KnowledgePage.css";

export const KnowledgePage = () => {
  const { t } = useTranslation();
  const lib = useLibrary();
  const upload = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const setupHint =
    !lib.models || lib.modelsReady || lib.editor || lib.error
      ? undefined
      : lib.models.phase === "idle"
        ? t("library.setupHint", { action: t("library.setupLink") })
        : t("library.manageLink");
  const selectionDisabled = lib.busy || !lib.selected.length;
  return (
    <main className="knowledge-page">
      <LibraryHeader
        title={t("libraryTitle")}
        onBack={() => useWorkspace.getState().showKnowledge(false)}
        trailing={!lib.editor && <KnowledgeSettingsLink status={lib.models} />}
      />
      <div className="library-content knowledge-page-inner">
        <div
          className="library-toolbar knowledge-tools"
          role="group"
          aria-label={t("libraryTitle")}
        >
          <span className="knowledge-selection" aria-live="polite" aria-atomic="true">
            {t("library.selected", { count: lib.selected.length })}
          </span>
          <span className="knowledge-import" title={setupHint}>
            <button
              type="button"
              className="library-toolbar-button"
              aria-label={t("library.create")}
              disabled={!lib.canAdd}
              title={setupHint}
              onClick={() => lib.start("create", [])}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span>{t("library.create")}</span>
            </button>
          </span>
          <span className="knowledge-import" title={setupHint}>
            <button
              type="button"
              className="library-toolbar-button"
              ref={upload}
              aria-label={t("library.upload")}
              disabled={!lib.canAdd}
              title={lib.canAdd ? lib.format : setupHint}
              onClick={() => input.current?.click()}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" />
              </svg>
              <span>{t("library.upload")}</span>
            </button>
          </span>
          <input
            hidden
            ref={input}
            type="file"
            multiple
            disabled={!lib.canAdd}
            accept={knowledgeAccept}
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (files.length) lib.addFiles(files);
            }}
          />
          <button
            type="button"
            className="library-toolbar-button"
            aria-label={t("library.add")}
            title={setupHint ?? t("library.addToNewTask")}
            disabled={!lib.canAddToTask(lib.selected)}
            onClick={() => lib.addToNewTask(lib.selected)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 10a8.5 8.5 0 1 0-15 7L3 21l5-2q2 1 4 1m6-6v8m-4-4h8" />
            </svg>
            <span>{t("library.add")}</span>
          </button>
          <button
            type="button"
            className="library-toolbar-button"
            aria-label={t("delete")}
            title={t("library.remove")}
            disabled={selectionDisabled}
            onClick={() => lib.start("remove", lib.selected)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
            </svg>
            <span>{t("delete")}</span>
          </button>
          <label className="library-toolbar-search">
            <input
              type="search"
              value={lib.query}
              maxLength={lib.limits?.nameCharacters}
              aria-label={t("library.search")}
              placeholder={t("library.search")}
              onChange={(e) => lib.setQuery(e.target.value)}
            />
          </label>
        </div>
        {lib.batch && (
          <UploadDialog
            retry={lib.busy ? undefined : lib.retryFile}
            batch={lib.batch}
            describe={lib.describe}
            close={() => {
              lib.dismissBatch();
              window.requestAnimationFrame(() => {
                const button = upload.current;
                if (button && document.activeElement === document.body) button.focus();
              });
            }}
          />
        )}
        {!lib.batch && lib.message && !lib.editor && <p role="alert">{lib.message}</p>}
        {!lib.batch && (lib.busy || (lib.loading && !lib.rows.length)) && (
          <p role="status">{t("loading")}</p>
        )}
        <DocumentList library={lib} />
        {(lib.total > 0 || lib.pageNumber > 1) && (
          <nav className="knowledge-pagination" aria-label={t("library.pagination")}>
            <span>{t("library.total", { count: lib.total })}</span>
            <button
              type="button"
              title={t("library.previous")}
              aria-label={t("library.previous")}
              disabled={lib.busy || lib.loading || lib.pageNumber === 1}
              onClick={lib.previous}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d="m15 6-6 6 6 6" />
              </svg>
            </button>
            <span aria-live="polite" aria-atomic="true">
              {t("library.page", { current: lib.pageNumber, pages: lib.pages })}
            </span>
            <button
              type="button"
              title={t("library.next")}
              aria-label={t("library.next")}
              disabled={lib.busy || lib.loading || !lib.hasNext}
              onClick={lib.next}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </button>
          </nav>
        )}
        {lib.editor && <DocumentDialog key={lib.editor.action} library={lib} editor={lib.editor} />}
      </div>
    </main>
  );
};

import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { TEXT_FILE_ACCEPT } from "../../../shared/prompt-files";
import { useWorkspace } from "../../state/workspace-store";
import { useLibrary } from "./useLibrary";
import { DocumentList } from "./DocumentList";
import { ModelSetup } from "./ModelSetup";
import { DocumentDialog } from "./DocumentDialog";
import "../../i18n/library";
import "./KnowledgePage.css";

export const KnowledgePage = () => {
  const { t } = useTranslation();
  const lib = useLibrary();
  const input = useRef<HTMLInputElement>(null);
  return (
    <main className="knowledge-page">
      <div className="knowledge-page-inner">
        <header>
          <button
            type="button"
            aria-label={t("automationBack")}
            title={t("automationBack")}
            onClick={() => useWorkspace.getState().showKnowledge(false)}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M20 12H4m7-7-7 7 7 7" />
            </svg>
          </button>
          <h1>{t("libraryTitle")}</h1>
        </header>
        <p>{t("library.subtitle")}</p>
        {!lib.editor && lib.models && <ModelSetup status={lib.models} manage={lib.manage} />}
        <div className="knowledge-tools">
          <button
            type="button"
            className="primary"
            disabled={lib.busy || !lib.limits}
            onClick={() => lib.start("create", [])}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            {t("library.create")}
          </button>
          <button
            type="button"
            disabled={lib.busy || !lib.limits}
            title={lib.format}
            onClick={() => input.current?.click()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" />
            </svg>
            {t("library.upload")}
          </button>
          <input
            hidden
            ref={input}
            type="file"
            multiple
            accept={TEXT_FILE_ACCEPT + ",.docx"}
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              if (files.length) lib.addFiles(files);
            }}
          />
          <label>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10" cy="10" r="7" />
              <path d="m15 15 6 6" />
            </svg>
            <input
              type="search"
              value={lib.query}
              maxLength={lib.limits?.nameCharacters}
              aria-label={t("library.search")}
              placeholder={t("library.search")}
              onChange={(e) => {
                lib.setQuery(e.target.value);
                lib.setChecked([]);
              }}
            />
          </label>
        </div>
        <div className="knowledge-tabs">
          {[true, false].map((recent) => (
            <button
              type="button"
              key={String(recent)}
              aria-pressed={lib.recent === recent}
              onClick={() => {
                lib.setRecent(recent);
                lib.setChecked([]);
              }}
            >
              {t(recent ? "library.recent" : "library.mine")}
            </button>
          ))}
        </div>
        {lib.message && !lib.editor && <p role="alert">{lib.message}</p>}
        {lib.notice && <p role="status">{lib.notice}</p>}
        {(lib.busy || lib.loading) && <p role="status">{t("loading")}</p>}
        <DocumentList library={lib} />
        {!lib.rows.length && !lib.loading && !lib.message && (
          <div className="knowledge-empty">
            <strong>
              {t(lib.query ? "library.missing" : lib.recent ? "library.empty" : "library.start")}
            </strong>
            <p>{lib.format}</p>
          </div>
        )}
        {lib.editor && <DocumentDialog key={lib.editor.action} library={lib} editor={lib.editor} />}
      </div>
    </main>
  );
};

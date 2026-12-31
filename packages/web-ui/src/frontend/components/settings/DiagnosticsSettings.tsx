import { useTranslation } from "react-i18next";

import { ActionButton } from "../ui/ActionButton";
import { Modal } from "../ui/Modal";
import { DiagnosticHistory } from "./DiagnosticHistory";
import { diagnosticExportLimit } from "./saveDiagnostics";
import { SettingsSelect } from "./SettingsSelect";
import { bytes, useDiagnostics } from "./useDiagnostics";
import "./DiagnosticsSettings.css";

export const DiagnosticsSettings = () => {
  const { t, i18n } = useTranslation();
  const log = useDiagnostics();
  const { rows, matching, loading, error, state, hours, module, preview, confirm, result } = log;
  const saving = result === "saving";
  const exportBytes = bytes(log.text);
  const tooLarge = exportBytes > diagnosticExportLimit;
  const size =
    log.usage < 1024
      ? log.usage + " B"
      : (log.usage / 1024).toLocaleString(i18n.language, { maximumFractionDigits: 1 }) + " KiB";
  const select = (
    name: string,
    value: string,
    options: string[],
    update: (value: string) => void,
  ) => (
    <div className="diagnostic-field">
      <span>{t("diag." + name)}</span>
      <SettingsSelect
        label={t("diag." + name)}
        value={value}
        disabled={saving}
        options={options.map((item) => ({
          value: item,
          name: t(item === "cancelled" ? item : "diag." + item),
        }))}
        onChange={(next) => {
          log.notify("");
          update(next);
        }}
      />
    </div>
  );
  const failure = error && <p role="alert">{t("diag.error")}</p>;
  const notice = result && (
    <p role={result === "saveFailed" ? "alert" : "status"}>{t("diag." + result)}</p>
  );
  return (
    <div className="diagnostics-settings">
      <header className="diagnostic-toolbar">
        <h3 className="settings-section-title">{t("diagnostics")}</h3>
        <div className="diagnostic-actions">
          <ActionButton
            className="ghost"
            disabled={loading || saving || log.clearing}
            onClick={() => {
              log.notify("");
              log.refresh();
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" />
            </svg>
            {t("diag.refresh")}
          </ActionButton>
          <ActionButton
            disabled={!matching.length || loading || saving || error}
            onClick={() => {
              log.notify("");
              log.show(true);
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" />
            </svg>
            {t("diag.preview")}
          </ActionButton>
        </div>
      </header>
      <div className="diagnostic-filters">
        {select("time", hours, ["1", "24", "168"], log.range)}
        {select("module", module, ["all", "knowledge", "voice"], log.filter)}
        {select(
          "status",
          state,
          ["failed", "success", "running", "cancelled", "all"],
          log.setState,
        )}
      </div>
      <section className="diagnostic-records" aria-label={t("diag.records")} aria-busy={loading}>
        <h4>
          {t("diag.records")}{" "}
          <small aria-live="polite">
            {t("diag.matches", { shown: matching.length, total: rows.length })}
          </small>
        </h4>
        {!confirm && failure}
        {!preview && notice}
        {loading && <p role="status">{t("loading")}</p>}
        {matching.length ? (
          <DiagnosticHistory
            key={[hours, module, state].join("-")}
            rows={matching}
            onExpired={log.invalidate}
          />
        ) : (
          !loading &&
          !error && (
            <div className="diagnostic-empty">
              <p>{t("diag.empty")}</p>
              {!!rows.length && (
                <ActionButton
                  onClick={() => {
                    log.range("168");
                    log.filter("all");
                    log.setState("all");
                  }}
                >
                  {t("diag.showAll")}
                </ActionButton>
              )}
            </div>
          )
        )}
      </section>
      <footer className="diagnostic-toolbar">
        <details>
          <summary>
            {t("diag.retention")} <small>{t("diag.usage", { size, count: rows.length })}</small>
          </summary>
          <p>{t("diag.privacy")}</p>
        </details>
        <ActionButton
          className="ghost diagnostic-clear"
          disabled={!rows.length || loading || saving || log.clearing}
          onClick={() => log.ask(true)}
        >
          {t("diag.clear")}
        </ActionButton>
      </footer>
      {confirm && (
        <Modal
          title={t("diag.clear")}
          className="diagnostic-dialog"
          closeDisabled={log.clearing}
          onClose={() => log.ask(false)}
        >
          <p>{t("diag.confirm")}</p>
          {failure}
          <div className="diagnostic-actions">
            <ActionButton disabled={log.clearing} onClick={() => log.ask(false)}>
              {t("cancel")}
            </ActionButton>
            <ActionButton className="diagnostic-clear" disabled={log.clearing} onClick={log.clear}>
              {t("diag.clear")}
            </ActionButton>
          </div>
        </Modal>
      )}
      {preview && (
        <Modal
          title={t("diag.preview")}
          className="diagnostic-dialog"
          closeLabel={t("close")}
          closeDisabled={saving}
          onClose={() => {
            log.show(false);
            log.notify("");
          }}
        >
          <p>{t("diag.share")}</p>
          <div className="diagnostic-toolbar">
            {select("format", log.format, ["json", "txt"], log.choose)}
            <small>
              {t("diag.size", {
                count: matching.length,
                bytes: exportBytes.toLocaleString(i18n.language),
              })}
            </small>
          </div>
          <pre>{log.text}</pre>
          <div className="diagnostic-actions">
            {tooLarge ? <p role="alert">{t("diag.tooLarge")}</p> : notice}
            <ActionButton
              className="primary"
              disabled={saving || tooLarge || !matching.length}
              onClick={log.save}
            >
              {t("diag.save")}
            </ActionButton>
          </div>
        </Modal>
      )}
    </div>
  );
};

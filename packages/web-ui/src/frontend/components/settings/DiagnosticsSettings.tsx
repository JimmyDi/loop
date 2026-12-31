import { useTranslation } from "react-i18next";

import { ActionButton } from "../ui/ActionButton";
import { Modal } from "../ui/Modal";
import { DiagnosticHistory } from "./DiagnosticHistory";
import { SettingsSelect } from "./SettingsSelect";
import { useDiagnostics } from "./useDiagnostics";
import "./DiagnosticsSettings.css";

export const DiagnosticsSettings = () => {
  const { t } = useTranslation();
  const log = useDiagnostics();
  const { rows, matching, loading, error, state, hours, module, saving, confirm, result } = log;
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
  const closeClear = () => log.ask(false);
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
            className="ghost"
            disabled={!matching.length || loading || saving || error || log.clearing}
            onClick={log.save}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" />
            </svg>
            {t("diag.export")}
          </ActionButton>
          <ActionButton
            className="ghost"
            disabled={!rows.length || loading || saving || log.clearing}
            onClick={() => log.ask(true)}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
            </svg>
            {t("diag.clear")}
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
        {!confirm && error && <p role="alert">{t("diag.error")}</p>}
        {notice}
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
              <svg width="64" height="64" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 12h4l3-8 4 16 3-8h4" />
              </svg>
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
      {confirm && (
        <Modal
          title={t("diag.clearTitle")}
          closeLabel={t("close")}
          className="diagnostic-dialog"
          closeDisabled={log.clearing}
          onClose={closeClear}
        >
          <p>{t("diag.confirm")}</p>
          {log.clearFailed && <p role="alert">{t("diag.clearFailed")}</p>}
          <footer>
            <ActionButton className="ghost" disabled={log.clearing} onClick={closeClear}>
              {t("cancel")}
            </ActionButton>
            <ActionButton className="diagnostic-clear" disabled={log.clearing} onClick={log.clear}>
              {t(log.clearing ? "diag.clearing" : "diag.clear")}
            </ActionButton>
          </footer>
        </Modal>
      )}
    </div>
  );
};

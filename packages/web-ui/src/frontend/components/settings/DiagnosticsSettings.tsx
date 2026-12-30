import { useTranslation } from "react-i18next";
import { DiagnosticDetails } from "../ui/DiagnosticDetails";
import { useDiagnostics, bytes } from "./useDiagnostics";
import "./DiagnosticsSettings.css";

export const DiagnosticsSettings = () => {
  const { t } = useTranslation();
  const {
    rows,
    matching,
    result,
    loading,
    error,
    confirm,
    state,
    hours,
    module,
    format,
    preview,
    text,
    usage,
    refresh,
    notify,
    ask,
    show,
    setState,
    range,
    filter,
    choose,
    clear,
    save,
    invalidate,
  } = useDiagnostics();
  const select = (
    name: string,
    value: string,
    options: string[],
    update: (value: string) => void,
  ) => (
    <label>
      {t("diag." + name)}
      <select
        disabled={result === "saving"}
        value={value}
        onChange={(event) => {
          show(false);
          notify("");
          update(event.target.value);
        }}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {t(option === "cancelled" ? option : "diag." + option)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="diagnostics-settings">
      <h2>{t("diagnostics")}</h2>
      <button
        type="button"
        disabled={loading || result === "saving"}
        onClick={() => {
          notify("");
          show(false);
          ask(false);
          refresh();
        }}
      >
        {t("diag.refresh")}
      </button>
      <p>{t("diag.privacy")}</p>
      <p>{t("diag.usage", { bytes: usage, total: rows.length })}</p>
      <div>
        {select("time", hours, ["1", "24", "168"], range)}
        {select("module", module, ["all", "knowledge", "voice"], filter)}
        {select("status", state, ["failed", "success", "running", "cancelled", "all"], setState)}
      </div>
      <div>
        {select("format", format, ["json", "txt"], choose)}
        <button
          type="button"
          disabled={!matching.length || loading || result === "saving"}
          onClick={() => {
            notify("");
            show(!preview);
          }}
        >
          {t("diag.preview")}
        </button>
        <button
          type="button"
          disabled={!rows.length || loading || result === "saving"}
          onClick={() => ask(true)}
        >
          {t("diag.clear")}
        </button>
      </div>
      {confirm && (
        <div role="alert">
          {t("diag.confirm")}
          <button type="button" onClick={clear}>
            {t("diag.clear")}
          </button>
          <button type="button" onClick={() => ask(false)}>
            {t("cancel")}
          </button>
        </div>
      )}
      {result && <p role={result === "saveFailed" ? "alert" : "status"}>{t("diag." + result)}</p>}
      {error && <p role="alert">{t("diag.error")}</p>}
      {!matching.length ? (
        <p>{t("diag.empty")}</p>
      ) : (
        preview && (
          <section>
            <p>{t("diag.size", { total: matching.length, bytes: bytes(text) })}</p>
            <pre>{text}</pre>
            <button type="button" disabled={result === "saving" || confirm} onClick={save}>
              {t("diag.save")}
            </button>
          </section>
        )
      )}
      {matching.map((row) => (
        <details key={row.traceId + row.revision}>
          <summary>
            {new Date(row.created).toLocaleString()} · {t("diag." + row.module)} ·{" "}
            {t(row.result === "cancelled" ? row.result : "diag." + row.result)} ·{" "}
            {row.code ?? row.stage}
          </summary>
          <DiagnosticDetails record={row} onExpired={invalidate} />
        </details>
      ))}
    </div>
  );
};

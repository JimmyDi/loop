import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { type Diagnostic, expires, plain, fresh } from "../../../shared/diagnostics";
import { useDiagnosticCheck, wasCleared } from "../../lib/diagnosticCheck";
import { ActionButton } from "./ActionButton";
import "../../i18n/diagnostics";
import "./DiagnosticDetails.css";

export const DiagnosticDetails = ({
  record,
  documentId,
  onExpired,
  inline = false,
}: {
  record: Diagnostic;
  documentId?: string;
  inline?: boolean;
  onExpired?: () => void;
}) => {
  const { t } = useTranslation();
  const [state, set] = useState("");
  const [expanded, expand] = useState(false);
  const { check, generation } = useDiagnosticCheck(
    record,
    [record],
    inline || expanded || state === "manual" || state === "checking",
    () => {
      set("expired");
      onExpired?.();
    },
    documentId,
  );
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => set("expired"), Math.max(0, expires(record) - Date.now()));
    return () => clearTimeout(timer);
  }, [record]);
  useEffect(() => {
    if (state === "manual") {
      field.current?.focus();
      field.current?.select();
    }
  }, [state]);
  if (wasCleared(record) || !fresh(record) || state === "expired")
    return <p>{t("diag.expired")}</p>;
  const text = plain(record);
  const copy = async () => {
    set("checking");
    const id = generation.current;
    if (!(await check()) || id !== generation.current) return;
    try {
      await navigator.clipboard.writeText(text);
      if (id === generation.current) set("copied");
    } catch {
      if (id === generation.current && (await check()) && id === generation.current) set("manual");
    }
  };
  return (
    <div className="diagnostic-details">
      {inline ? (
        <pre>{text}</pre>
      ) : (
        <>
          <p>{t("diag.privacy")}</p>
          <details onToggle={(event) => expand(event.currentTarget.open)}>
            <summary>{t("diag.details")}</summary>
            <pre>{text}</pre>
          </details>
        </>
      )}
      {inline && <p>{t("diag.share")}</p>}
      <ActionButton disabled={state === "checking"} onClick={copy}>
        {t("diag.copy")}
      </ActionButton>
      <span role="status">{state && state !== "checking" && t("diag." + state)}</span>
      {state === "manual" && (
        <textarea
          ref={field}
          aria-label={t("diag.manual")}
          readOnly
          value={text}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </div>
  );
};

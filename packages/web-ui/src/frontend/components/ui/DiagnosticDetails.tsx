import { Fragment, useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { type Diagnostic, diagnosticContent, expires, fresh } from "../../../shared/diagnostics";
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
  const visible = inline || expanded;
  const { check, generation } = useDiagnosticCheck(
    record,
    [record],
    visible,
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
    if (state !== "copied") return;
    const timer = setTimeout(() => set(""), 3000);
    return () => clearTimeout(timer);
  }, [state]);
  useEffect(() => {
    if (state === "manual") {
      field.current?.focus();
      field.current?.select();
    }
  }, [state]);
  if (wasCleared(record) || !fresh(record) || state === "expired")
    return <p>{t("diag.expired")}</p>;
  const { rows, text } = visible ? diagnosticContent(record) : { rows: [], text: "" };
  const copied = state === "copied";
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
      {!inline && (
        <ActionButton
          className="ghost diagnostic-toggle"
          aria-expanded={expanded}
          onClick={() => {
            generation.current++;
            set("");
            expand(!expanded);
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m6 3 5 5-5 5" />
          </svg>
          {t(expanded ? "diag.hideDetails" : "diag.details")}
        </ActionButton>
      )}
      {visible && (
        <div className="diagnostic-report">
          <dl>
            {rows.map(([label, value]) => (
              <Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </Fragment>
            ))}
          </dl>
          <ActionButton
            className="ghost diagnostic-copy"
            disabled={state === "checking" || copied}
            onClick={copy}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {copied ? (
                <path d="m5 12 4 4L19 6" />
              ) : (
                <>
                  <rect x="8" y="3" width="12" height="13" rx="2" />
                  <path d="M16 16v5H4V8h4" />
                </>
              )}
            </svg>
            <span role="status">{t(copied ? "copied" : "copy")}</span>
          </ActionButton>
        </div>
      )}
      {state === "manual" && (
        <>
          <span role="status">{t("diag.manual")}</span>
          <textarea
            ref={field}
            aria-label={t("diag.manual")}
            readOnly
            value={text}
            onFocus={(event) => event.currentTarget.select()}
          />
        </>
      )}
    </div>
  );
};

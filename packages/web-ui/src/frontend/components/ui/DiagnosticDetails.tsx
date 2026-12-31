import { Fragment, useState, useEffect, useEffectEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  type Diagnostic,
  diagnosticContent,
  diagnosticFields,
  expires,
  fresh,
} from "../../../shared/diagnostics";
import { useCopy } from "../../hooks/useCopy";
import { useDiagnosticCheck, wasCleared } from "../../lib/diagnosticCheck";
import { ActionButton } from "./ActionButton";
import "../../i18n/diagnostics";
import "./DiagnosticDetails.css";

type Props =
  | { record: Diagnostic; summary?: never; documentId?: string; onExpired?: () => void }
  | { record?: never; summary: [string, string][]; documentId?: never; onExpired?: never };

export const DiagnosticDetails = ({ summary, record, documentId, onExpired }: Props) => {
  const { t } = useTranslation();
  const [expired, setExpired] = useState(false);
  const { status, pending, copy } = useCopy(3000);
  const { check, generation, invalidate } = useDiagnosticCheck(
    record,
    record ? [record] : [],
    !!record,
    () => {
      setExpired(true);
      onExpired?.();
    },
    documentId,
  );
  const expire = useEffectEvent(invalidate);
  useEffect(() => {
    if (!record) return;
    const timer = setTimeout(() => expire(), Math.max(0, expires(record) - Date.now()));
    return () => clearTimeout(timer);
  }, [record]);
  if (record && (wasCleared(record) || !fresh(record) || expired))
    return <p>{t("diag.expired")}</p>;
  const { rows, text } = record ? diagnosticContent(record) : diagnosticFields(summary);
  const copied = status === "copied";
  const verifiedText = async () => {
    const id = generation.current;
    if (!(await check()) || id !== generation.current) throw new Error("Diagnostic unavailable");
    return text;
  };
  return (
    <div className="diagnostic-details">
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
          disabled={pending || copied}
          onClick={() => void copy(record ? verifiedText : text)}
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
          <span role="status">{t(status)}</span>
        </ActionButton>
      </div>
    </div>
  );
};

import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Diagnostic } from "../../../shared/diagnostics";
import { knowledgeIcon } from "../../lib/knowledge-icon";
import { ActionButton } from "../ui/ActionButton";
import { DiagnosticDetails } from "../ui/DiagnosticDetails";
import "./DiagnosticHistory.css";

const pageSize = 10;

export const DiagnosticHistory = ({
  rows,
  onExpired,
}: {
  rows: Diagnostic[];
  onExpired(): void;
}) => {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [limit, setLimit] = useState(pageSize);
  const [selected, select] = useState<string>();
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "medium" });

  return (
    <div className="diagnostic-history">
      <ul>
        {rows.slice(0, limit).map((row, index) => {
          const key = row.traceId + row.revision;
          const open = selected === key;
          const panel = id + index;
          return (
            <li key={key}>
              <ActionButton
                className="ghost diagnostic-row"
                aria-expanded={open}
                aria-controls={open ? panel : undefined}
                onClick={() => select(open ? undefined : key)}
              >
                <svg className="diagnostic-module" viewBox="0 0 24 24" aria-hidden="true">
                  {row.module === "knowledge" ? (
                    <path d={knowledgeIcon} />
                  ) : (
                    <>
                      <rect x="9" y="2" width="6" height="13" rx="3" />
                      <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" />
                    </>
                  )}
                </svg>
                <span className="diagnostic-description">
                  <span>
                    {t("diag." + row.module)} · {t("diag.stages." + row.stage, row.stage)}
                  </span>
                  <span className="diagnostic-meta">
                    <time dateTime={new Date(row.created).toISOString()}>
                      {date.format(row.created)}
                    </time>
                    {row.code && <code>{row.code}</code>}
                  </span>
                </span>
                <span className="diagnostic-status" data-result={row.result}>
                  {t(row.result === "cancelled" ? row.result : "diag." + row.result)}
                </span>
                <svg className="diagnostic-chevron" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </ActionButton>
              {open && (
                <div id={panel}>
                  <DiagnosticDetails inline record={row} onExpired={onExpired} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length > limit && (
        <ActionButton className="ghost" onClick={() => setLimit(limit + pageSize)}>
          {t("diag.more")}
        </ActionButton>
      )}
    </div>
  );
};

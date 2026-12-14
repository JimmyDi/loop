import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../lib/api";
import { isNothingToCompact } from "../../lib/compaction-notice";
import "./ErrorNotice.css";

export const ErrorNotice = ({
  error,
  dismissible = false,
  informational = false,
}: {
  error?: unknown;
  dismissible?: boolean;
  informational?: boolean;
}) => {
  const { t } = useTranslation();
  const [dismissedError, setDismissedError] = useState<unknown>();
  const nothingToCompact = isNothingToCompact(error);
  const status = informational || nothingToCompact;

  useEffect(() => setDismissedError(undefined), [error]);
  useEffect(() => {
    if (!nothingToCompact || !dismissible) return;
    const timer = window.setTimeout(() => setDismissedError(() => error), 5000);
    return () => window.clearTimeout(timer);
  }, [error, nothingToCompact, dismissible]);

  if (!error || (dismissible && dismissedError === error)) return null;

  const message = nothingToCompact
    ? t("errors.nothing_to_compact")
    : error instanceof ApiError
      ? error.code === "operation_failed" && error.message
        ? error.message
        : t("errors." + error.code, { defaultValue: error.message })
      : error instanceof Error
        ? error.message
        : String(error);

  return (
    <div
      className="error-notice"
      role={status ? "status" : "alert"}
      data-informational={status || undefined}
      data-dismissible={dismissible || undefined}
    >
      {!status && <strong>{t("failed")}</strong>}
      <span>{message}</span>
      {/connection error|connection timed out|request timed out/i.test(message) && (
        <span>{t("modelConnectionHint")}</span>
      )}
      {dismissible && (
        <button
          type="button"
          className="error-notice-close"
          aria-label={t("close")}
          title={t("close")}
          onClick={() => setDismissedError(() => error)}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="m6 6 12 12M6 18 18 6" />
          </svg>
        </button>
      )}
    </div>
  );
};

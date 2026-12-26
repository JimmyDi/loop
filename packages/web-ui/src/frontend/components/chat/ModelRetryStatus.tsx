import { useTranslation } from "react-i18next";

import "./ModelRetryStatus.css";

export const ModelRetryStatus = ({
  attempt,
  maxRetries,
  active = true,
}: {
  attempt: number;
  maxRetries: number;
  active?: boolean;
}) => {
  const { t } = useTranslation();

  return (
    <div
      className="model-retry-status"
      data-active={active}
      role={active ? "status" : undefined}
      aria-live={active ? "polite" : undefined}
      aria-atomic={active || undefined}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M3 9a15 15 0 0 1 18 0M6 12.5a10 10 0 0 1 12 0M9 16a5 5 0 0 1 6 0" />
        <circle cx="12" cy="19" r=".8" fill="currentColor" stroke="none" />
      </svg>
      <span>{t("modelReconnecting", { attempt, maxRetries })}</span>
    </div>
  );
};

import { useTranslation } from "react-i18next";

import "./ModelRetryStatus.css";

export const ModelRetryStatus = ({
  attempt,
  maxRetries,
  active = true,
  previous = 0,
}: {
  attempt: number;
  maxRetries: number;
  active?: boolean;
  previous?: number;
}) => {
  const { t } = useTranslation();

  // A single saved counter can represent several retries with no intervening text.
  return Array.from({ length: attempt - previous }, (_, index) => {
    const current = previous + index + 1;
    const live = active && current === attempt;
    return (
      <div
        key={current}
        className="model-retry-status"
        data-active={live}
        role={live ? "status" : undefined}
        aria-live={live ? "polite" : undefined}
        aria-atomic={live || undefined}
      >
        <span className="model-retry-icon" aria-hidden="true" />
        <span>{t("modelReconnecting", { attempt: current, maxRetries })}</span>
      </div>
    );
  });
};

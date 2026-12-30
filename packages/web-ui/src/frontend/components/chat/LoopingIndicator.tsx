import { useTranslation } from "react-i18next";

import "./LoopingIndicator.css";

export const LoopingIndicator = ({ label }: { label?: string }) => {
  const { t } = useTranslation();

  return (
    <div className="looping-indicator" role="status" aria-live="polite" aria-atomic="true">
      <span className="looping-indicator-text">{label ?? t("looping", "Looping...")}</span>
    </div>
  );
};

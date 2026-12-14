import { useTranslation } from "react-i18next";

import { ActionButton } from "../ui/ActionButton";
import "./MapOpenButton.css";

export const MapOpenButton = ({
  disabled,
  onClick,
}: {
  disabled: boolean;
  onClick: () => void;
}) => {
  const { t } = useTranslation();
  const label = t("openUi.openMapInPanel");
  return (
    <ActionButton
      className="icon ghost map-open-button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M15 4v16m-8-8h5m-2-2 2 2-2 2" />
      </svg>
    </ActionButton>
  );
};

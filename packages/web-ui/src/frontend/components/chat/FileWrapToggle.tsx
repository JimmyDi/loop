import { useTranslation } from "react-i18next";

import { ActionButton } from "../ui/ActionButton";
import "../../i18n/project-files";
import "./FileWrapToggle.css";

export const FileWrapToggle = ({
  previewId,
  wrap,
  disabled = false,
  onToggle,
}: {
  previewId: string;
  wrap: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) => {
  const { t } = useTranslation();
  return (
    <ActionButton
      className="project-files-wrap-toggle icon ghost"
      aria-label={t("projectFiles.wrapLines")}
      disabled={disabled}
      aria-pressed={wrap}
      aria-controls={previewId}
      title={t("projectFiles.wrapLines")}
      onClick={onToggle}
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
        <path d="M4 6h16M4 11h13a3.5 3.5 0 0 1 0 7h-5m3-3-3 3 3 3M4 16h4" />
      </svg>
    </ActionButton>
  );
};

import { ActionButton } from "./ActionButton";
import "./IconActionButton.css";

export const browserTakeControlIcon = "M4 4h16v12H4zM8 20h8m-4-4v4m-2-12 5 3-5 2Z";

export const IconActionButton = ({
  label,
  icon,
  disabled,
  tooltipPlacement = "top",
  onClick,
}: {
  label: string;
  icon: string;
  disabled?: boolean;
  tooltipPlacement?: "top" | "bottom";
  onClick(): void;
}) => (
  <span className="icon-action" data-tooltip-placement={tooltipPlacement}>
    <ActionButton className="icon ghost" aria-label={label} disabled={disabled} onClick={onClick}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={icon} />
      </svg>
    </ActionButton>
    <span className="icon-action-tooltip" aria-hidden="true">
      {label}
    </span>
  </span>
);

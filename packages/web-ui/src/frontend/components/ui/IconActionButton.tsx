import type { MouseEventHandler } from "react";

import { ActionButton } from "./ActionButton";
import "./IconActionButton.css";

export const browserTakeControlIcon = "M4 4h16v12H4zM8 20h8m-4-4v4m-2-12 5 3-5 2Z";
export const sandboxDesktopIcon =
  "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm5 16h8m-4-4v4";

export const IconActionButton = ({
  label,
  icon,
  disabled,
  tooltipPlacement = "top",
  link,
  onClick,
}: {
  label: string;
  icon: string;
  disabled?: boolean;
  tooltipPlacement?: "top" | "bottom";
} & (
  | { onClick(): void; link?: never }
  | {
      link:
        | {
            href: string;
            download?: string;
            "aria-disabled"?: boolean;
            onClick?: MouseEventHandler<HTMLAnchorElement>;
          }
        | undefined;
      onClick?: never;
    }
)) => {
  const glyph = (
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
  );
  return (
    <span className="icon-action" data-tooltip-placement={tooltipPlacement}>
      {link && !disabled ? (
        <a className="action-button icon ghost" aria-label={label} {...link}>
          {glyph}
        </a>
      ) : (
        <ActionButton
          className="icon ghost"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {glyph}
        </ActionButton>
      )}
      <span className="icon-action-tooltip" aria-hidden="true">
        {label}
      </span>
    </span>
  );
};

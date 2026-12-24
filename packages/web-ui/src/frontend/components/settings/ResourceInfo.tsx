import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { ActionButton } from "../ui/ActionButton";
import "./ResourceInfo.css";

export const ResourceInfo = ({
  label,
  children,
  openOnHover = false,
  panelClassName = "",
}: {
  label: string;
  children: ReactNode;
  openOnHover?: boolean;
  panelClassName?: string;
}) => {
  const id = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const bounds = panel.current.getBoundingClientRect();
    const below = anchor.bottom + 8;
    const top =
      below + bounds.height <= window.innerHeight - 12 ? below : anchor.top - bounds.height - 8;
    setPosition({
      left: Math.max(12, Math.min(anchor.left, window.innerWidth - bounds.width - 12)),
      top: Math.max(12, top),
    });
    const dismiss = () => setOpen(false);
    const onScroll = (event: Event) => {
      if (event.target !== panel.current) dismiss();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open, children]);

  const show = openOnHover ? () => setOpen(true) : undefined;
  return (
    <div
      className="resource-info"
      onMouseEnter={show}
      onMouseLeave={(event) => {
        if (openOnHover && !panel.current?.contains(event.relatedTarget as Node | null))
          setOpen(false);
      }}
      onFocus={show}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <ActionButton
        ref={trigger}
        className="icon ghost"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(openOnHover || !open);
        }}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 10.5v6M12 7v1" />
        </svg>
      </ActionButton>
      {open &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="tooltip"
            className={"resource-info-panel " + panelClassName}
            style={position}
            onMouseLeave={openOnHover ? () => setOpen(false) : undefined}
          >
            {children}
          </div>,
          trigger.current?.closest("dialog") ?? document.body,
        )}
    </div>
  );
};

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

export const useProjectMenu = <T extends HTMLElement = HTMLButtonElement>(
  point?: { x: number; y: number },
  placement: "left" | "right" | "side" = "right",
  { focusMenu = true } = {},
) => {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const trigger = useRef<T>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = (restore = true) => {
    setOpen(false);
    if (restore) trigger.current?.focus();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = trigger.current?.getBoundingClientRect();
    const menu = panel.current;
    if (!anchor || !menu) return;
    const gap = 6;
    const inset = 8;
    const maxLeft = window.innerWidth - menu.offsetWidth - inset;
    const maxTop = window.innerHeight - menu.offsetHeight - inset;
    let left = point?.x ?? (placement === "left" ? anchor.left : anchor.right - menu.offsetWidth);
    let top = point?.y ?? anchor.bottom + gap;
    if (placement === "side" && point?.x === undefined) {
      const rightSide = anchor.right + gap;
      const leftSide = anchor.left - gap - menu.offsetWidth;
      if (rightSide <= maxLeft) {
        left = rightSide;
        top = anchor.top;
      } else if (leftSide >= inset) {
        left = leftSide;
        top = anchor.top;
      }
    }
    setPosition({
      top: Math.max(inset, Math.min(top, maxTop)),
      left: Math.max(inset, Math.min(left, maxLeft)),
    });
    if (focusMenu) {
      (menu.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? menu).focus();
    }
  }, [open, point?.x, point?.y, placement, focusMenu]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    };
    const reposition = () => setOpen(false);
    const scroll = (event: Event) => {
      if (!panel.current?.contains(event.target as Node)) close(focusMenu);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, focusMenu]);

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Tab") {
      close();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [
      ...(panel.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ??
        []),
    ];
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (current + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
    items[next]?.focus();
  };

  return { open, setOpen, position, trigger, panel, close, navigate };
};

import { type RefObject, useEffect } from "react";

export const useProjectQuickOpen = (
  input: RefObject<HTMLInputElement | null>,
  visible: boolean,
  open: boolean,
  onOpen: () => void,
) => {
  useEffect(() => {
    if (visible && open) input.current?.focus({ preventScroll: true });
  }, [visible, open]);
  useEffect(() => {
    if (!visible) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "p"
      )
        return;
      event.preventDefault();
      if (!open) onOpen();
      else input.current?.focus({ preventScroll: true });
      input.current?.select();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [visible, open, onOpen]);
};

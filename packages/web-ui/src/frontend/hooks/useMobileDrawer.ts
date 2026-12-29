import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

const drawerQuery = "(max-width: 767px), (pointer: coarse) and (max-width: 1024px)";

export const useMobileDrawer = (
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  close: (open: boolean) => void,
  background?: RefObject<HTMLElement | null>,
) => {
  const [mobile, setMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia(drawerQuery).matches,
  );
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;

    if (!element) return;

    const media = window.matchMedia(drawerQuery);
    const main = background?.current;

    const update = () => {
      setMobile(media.matches);
      element.inert = media.matches && !open;
      if (main) main.inert = media.matches && open;
    };
    const keydown = (event: KeyboardEvent) => {
      if (
        !open ||
        !media.matches ||
        event.defaultPrevented ||
        !element.contains(event.target as Node)
      )
        return;

      if (event.key === "Escape") {
        event.preventDefault();
        close(false);
      }

      if (event.key !== "Tab") return;

      const controls = [
        ...element.querySelectorAll<HTMLElement>("button,select,input,a[href],[tabindex]"),
      ].filter(
        (control) =>
          control.tabIndex >= 0 &&
          !control.matches(":disabled") &&
          !control.closest("[hidden],[inert]"),
      );
      const first = controls[0];
      const last = controls.at(-1);

      if (
        (event.shiftKey && document.activeElement === first) ||
        (!event.shiftKey && document.activeElement === last)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };

    update();
    const resize = () => {
      update();
      if (!media.matches && open) close(false);
    };
    media.addEventListener("change", resize);
    // Let nested React menus handle Escape before the drawer.
    document.addEventListener("keydown", keydown);

    return () => {
      media.removeEventListener("change", resize);
      document.removeEventListener("keydown", keydown);
      element.inert = false;
      if (main) main.inert = false;
    };
  }, [ref, open, close, background]);

  // Wait for React to remove desktop-only inert before focusing the drawer.
  useLayoutEffect(() => {
    if (!mobile) {
      opener.current = null;
      return;
    }
    if (open) {
      opener.current =
        background?.current?.querySelector<HTMLElement>(".session-folder") ??
        (document.activeElement as HTMLElement | null);
      ref.current?.querySelector<HTMLElement>("button")?.focus();
    } else {
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [mobile, open, ref, background]);

  return mobile;
};

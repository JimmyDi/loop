import { useEffect, useRef, useState } from "react";

import { browserTab } from "../lib/desktop-browser";
import type { BrowserRequest } from "../lib/desktop-browser";

export const useDesktopBrowserView = (
  id: string,
  url: string,
  visible: boolean,
  onTitleChange?: (title: string) => void,
  session?: string,
) => {
  const titleChange = useRef(onTitleChange);
  titleChange.current = onTitleChange;
  const surface = useRef<HTMLDivElement>(null);
  const [address, setAddress] = useState(url);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const action = (request: BrowserRequest) => {
    const run = async () => {
      if (request.action === "openExternal") {
        const current = await browserTab(id, { action: "location" });
        return browserTab(id, { ...request, url: current ?? request.url });
      }
      return browserTab(id, request);
    };
    void run().catch(() => setError(true));
  };

  useEffect(() => {
    if (!visible || !surface.current) return;
    const element = surface.current;
    let frame = 0;
    let previous = "";
    let busy = false;
    let stopped = false;
    let failed = false;
    const sync = () => {
      frame = requestAnimationFrame(sync);
      if (busy || failed) return;
      const rect = element.getBoundingClientRect();
      const bounds = {
        x: Math.max(0, Math.round(rect.left)),
        y: Math.max(0, Math.round(rect.top)),
        width:
          Math.min(Math.round(rect.right), window.innerWidth) - Math.max(0, Math.round(rect.left)),
        height:
          Math.min(Math.round(rect.bottom), window.innerHeight) - Math.max(0, Math.round(rect.top)),
      };
      // A native child view is layered above HTML overlays.
      const covered =
        document.hidden ||
        Boolean(document.querySelector("dialog[open], .workspace-panel-tab-menu"));
      const show = !covered && bounds.width > 0 && bounds.height > 0;
      const layout = show ? JSON.stringify(bounds) : "hidden";
      if (previous === layout) return;
      previous = layout;
      busy = true;
      void browserTab(
        id,
        show
          ? { action: "show", url, bounds, ...(session ? { session } : {}) }
          : { action: "hide" },
      )
        .catch(() => {
          if (stopped) return;
          failed = true;
          setError(true);
        })
        .finally(() => {
          busy = false;
        });
    };
    sync();
    const locations = window.setInterval(() => {
      if (busy || failed || previous === "hidden") return;
      void Promise.all([
        browserTab(id, { action: "location" }),
        browserTab(id, { action: "title" }),
      ])
        .then(([location, title]) => {
          if (stopped) return;
          if (location) setAddress(location);
          const label = title?.trim() || URL.parse(location ?? url)?.host;
          if (label) titleChange.current?.(label);
        })
        .catch(() => {});
    }, 500);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      clearInterval(locations);
      void browserTab(id, { action: "hide" }).catch(() => {});
    };
  }, [id, url, visible, attempt, session]);

  return {
    address,
    surface,
    error,
    action,
    retry: () => {
      setError(false);
      setAttempt((value) => value + 1);
    },
  };
};

import { useEffect, useRef, useState } from "react";

import { browserTab } from "../lib/desktop-browser";
import type { BrowserRequest } from "../lib/desktop-browser";

export const useDesktopBrowserView = (id: string, url: string, visible: boolean) => {
  const surface = useRef<HTMLDivElement>(null);
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const [address, setAddress] = useState(url);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const send = (request: BrowserRequest) => {
    const result = pending.current.then(() => browserTab(id, request));
    pending.current = result.catch(() => {});
    return result;
  };
  const action = (request: BrowserRequest) => void send(request).catch(() => setError(true));

  useEffect(() => {
    return () => {
      pending.current = pending.current
        .then(() => browserTab(id, { action: "close" }))
        .catch(() => {});
    };
  }, [id]);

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
      // A native child view is layered above HTML, including modal dialogs.
      const covered = document.hidden || Boolean(document.querySelector("dialog[open]"));
      const show = !covered && bounds.width > 0 && bounds.height > 0;
      const layout = show ? JSON.stringify(bounds) : "hidden";
      if (previous === layout) return;
      previous = layout;
      busy = true;
      void send(show ? { action: "show", url, bounds } : { action: "hide" })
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
      void send({ action: "location" })
        .then((location) => {
          if (location && !stopped) setAddress(location);
        })
        .catch(() => {});
    }, 500);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      clearInterval(locations);
      void send({ action: "hide" }).catch(() => {});
    };
  }, [id, url, visible, attempt]);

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

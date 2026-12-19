import { useEffect, useRef, useState } from "react";

import { browserTab } from "../lib/desktop-browser";
import type { BrowserRequest } from "../lib/desktop-browser";

type BrowserStatus = {
  url: string | null;
  title: string | null;
  loading: boolean;
  progress: number | null;
};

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
  // null denotes an active load without an estimate, undefined denotes idle.
  const [progress, setProgress] = useState<number | null | undefined>(null);
  const navigation = useRef(0);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const action = (request: BrowserRequest) => {
    const run = async () => {
      if (request.action === "openExternal") {
        const current = await browserTab(id, { action: "location" });
        return browserTab(id, { ...request, url: current ?? request.url });
      }
      navigation.current++;
      setProgress(null);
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
    let reading = false;
    let lastLabel = "";
    let nextRead = 0;
    let generation = navigation.current;
    const readStatus = async () => {
      if (reading || stopped || busy || failed || previous === "hidden") return;
      if (generation === navigation.current && performance.now() < nextRead) return;
      generation = navigation.current;
      reading = true;
      let delay = 500;
      try {
        const raw = await browserTab(id, { action: "status" });
        if (stopped || generation !== navigation.current) return;
        if (!raw) {
          setProgress(undefined);
          return;
        }
        const status: BrowserStatus = JSON.parse(raw);
        if (status.url && /^https?:\/\//i.test(status.url)) setAddress(status.url);
        const label = status.title?.trim() || URL.parse(status.url ?? url)?.host;
        if (label && label !== lastLabel) {
          lastLabel = label;
          titleChange.current?.(label);
        }
        if (status.loading) delay = 100;
        const estimate = status.progress;
        setProgress(
          !status.loading
            ? undefined
            : estimate === null
              ? null
              : Math.round(Math.min(1, Math.max(0, estimate)) * 100),
        );
      } catch {
        if (!stopped && generation === navigation.current) setProgress(undefined);
      } finally {
        reading = false;
        nextRead = performance.now() + delay;
      }
    };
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
          if (show) void readStatus();
        });
    };
    sync();
    const locations = window.setInterval(readStatus, 100);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      clearInterval(locations);
      void browserTab(id, { action: "hide" }).catch(() => {});
    };
  }, [id, url, visible, attempt, session]);

  return {
    address,
    progress: error ? undefined : progress,
    surface,
    error,
    action,
    retry: () => {
      setError(false);
      setProgress(null);
      setAttempt((value) => value + 1);
    },
  };
};

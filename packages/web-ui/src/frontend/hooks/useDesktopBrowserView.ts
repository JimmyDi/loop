import { useEffect, useRef, useState } from "react";

import { recordBrowserPage } from "../lib/browser-history";
import { browserTab, browserUrl } from "../lib/desktop-browser";
import type { BrowserRequest } from "../lib/desktop-browser";
import { createBrowserProgress } from "./browser-progress";
import type { BrowserProgress } from "./browser-progress";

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
  onTitleChange?: (title: string, url: string) => void,
  session?: string,
) => {
  const titleChange = useRef(onTitleChange);
  titleChange.current = onTitleChange;
  const surface = useRef<HTMLDivElement>(null);
  const [address, setAddress] = useState(url);
  const initialUrl = useRef(url).current;
  // null denotes an active load without an estimate, undefined denotes idle.
  const [progress, setProgress] = useState<BrowserProgress>(null);
  const [indicator] = useState(() => createBrowserProgress(setProgress));

  useEffect(() => {
    indicator.start();
    return indicator.cancel;
  }, [indicator, id]);

  const navigation = useRef(0);
  const failedDestination = useRef<string | undefined>(undefined);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const action = (request: BrowserRequest) => {
    const run = async () => {
      if (request.action === "openExternal") {
        const current = await browserTab(id, { action: "location" });
        return browserTab(id, { ...request, url: current ?? request.url });
      }
      failedDestination.current = undefined;
      setError(false);
      if (request.action === "navigate") {
        setAddress(request.url);
      }
      navigation.current++;
      indicator.start();
      return browserTab(id, request);
    };
    const pending = run();
    const generation = navigation.current;
    void pending.catch(() => {
      if (navigation.current !== generation) return;
      failedDestination.current = request.action === "navigate" ? request.url : undefined;
      setError(true);
    });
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
    let lastUrl = "";
    let lastAddress: string | undefined;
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
          indicator.reset();
          return;
        }
        const status: BrowserStatus = JSON.parse(raw);
        let addressChanged = false;
        const current = status.url && browserUrl(status.url);
        if (current) {
          const page = current.href.split("#", 1)[0];
          addressChanged = lastAddress !== undefined && lastAddress !== page;
          lastAddress = page;
          setAddress(current.href);
          const label = status.title?.trim() || current.host;
          if (label !== lastLabel || current.href !== lastUrl) {
            lastLabel = label;
            lastUrl = current.href;
            titleChange.current?.(label, current.href);
          }
          if (!status.loading) recordBrowserPage(id, current.href, label);
        }
        if (status.loading) {
          delay = 100;
          indicator.update(status.progress);
        } else {
          indicator.finish(addressChanged);
        }
      } catch {
        if (!stopped && generation === navigation.current) indicator.reset();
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
          ? { action: "show", url: initialUrl, bounds, ...(session ? { session } : {}) }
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
  }, [id, initialUrl, visible, attempt, session, indicator]);

  return {
    address,
    progress: error ? undefined : progress,
    surface,
    error,
    action,
    retry: () => {
      if (failedDestination.current) {
        action({ action: "navigate", url: failedDestination.current });
        return;
      }
      setError(false);
      indicator.start();
      setAttempt((value) => value + 1);
    },
  };
};

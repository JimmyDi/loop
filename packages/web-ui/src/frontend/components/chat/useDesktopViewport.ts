import { useEffect, useRef, useState } from "react";

import { command } from "../../lib/api";

export const desktopSize = (width: number, height: number) => {
  const scale = Math.min(1920 / Math.max(width, height), Math.max(1, 960 / width, 640 / height));
  return {
    width: Math.max(800, Math.round(width * scale)),
    height: Math.max(480, Math.round(height * scale)),
  };
};

export const useDesktopViewport = (sessionId: string, visible: boolean, connected: boolean) => {
  const panel = useRef<HTMLElement>(null);
  const [fixed, setFixed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === panel.current);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  const toggleFullscreen = async () => {
    if (document.fullscreenElement === panel.current && document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    if (fullscreen) {
      setFullscreen(false);
      return;
    }
    if (panel.current?.requestFullscreen) {
      try {
        await panel.current.requestFullscreen();
        return;
      } catch {
        /* Embedded views can deny native fullscreen. */
      }
    }
    setFullscreen(true);
  };
  useEffect(() => {
    if (visible) return;
    setFullscreen(false);
    if (document.fullscreenElement && document.fullscreenElement === panel.current)
      void document.exitFullscreen();
  }, [visible]);

  const viewport = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const element = viewport.current;
    if (!visible || !connected || !element || typeof ResizeObserver === "undefined") return;
    let timer: number | undefined;
    let disposed = false;
    let sending = false;
    type Size = ReturnType<typeof desktopSize>;
    let last: Size | undefined;
    let next: Size | undefined;
    const same = (a: Size | undefined, b: Size | undefined) =>
      a?.width === b?.width && a?.height === b?.height;
    let retries = 0;
    setUnavailable(false);
    const schedule = (delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void send(), delay);
    };
    const send = async () => {
      if (disposed || sending || !next || same(next, last)) return;
      const target = next;
      sending = true;
      const result = await command<{ status: string }>(
        "/sandbox-desktop/" + sessionId + "/resize",
        target,
      ).catch(() => null);
      sending = false;
      if (disposed) return;
      if (result?.status === "applied") last = target;
      if (!same(next, target)) {
        schedule(200);
        return;
      }
      if (result?.status === "busy" && retries++ < 10) {
        schedule(600);
        return;
      }
      setUnavailable(result?.status !== "applied");
    };
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width < 1 || height < 1) return;
      const size = fixed ? { width: 1280, height: 800 } : desktopSize(width, height);
      if (same(next, size)) return;
      next = size;
      retries = 0;
      schedule(250);
    });
    observer.observe(element);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [sessionId, visible, connected, fixed]);
  return { panel, viewport, unavailable, fullscreen, toggleFullscreen, fixed, setFixed };
};

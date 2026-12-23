import { useEffect, useRef, useState } from "react";

import { command } from "../../lib/api";
import { useTheme } from "../../state/theme-store";

export const desktopSize = (width: number, height: number) => {
  // Bound the framebuffer even when the minimum width forces letterboxing.
  const pixels = 1280 * 800;
  const scale = Math.min(
    1920 / Math.max(width, height),
    Math.sqrt(pixels / (width * height)),
    Math.max(1, 800 / width, 480 / height),
  );
  const w = Math.max(800, Math.floor(width * scale));
  return {
    width: w,
    height: Math.max(480, Math.min(Math.floor(pixels / w), Math.floor(height * scale))),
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

  const preference = useTheme((state) => state.theme);
  const viewport = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const element = viewport.current;
    if (!visible || !connected || !element || typeof ResizeObserver === "undefined") return;
    let timer: number | undefined;
    let disposed = false;
    let sending = false;
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    type Size = ReturnType<typeof desktopSize> & { theme: "light" | "dark" };
    let last: Size | undefined;
    let next: Size | undefined;
    const same = (a: Size | undefined, b: Size | undefined) =>
      a?.width === b?.width && a?.height === b?.height && a?.theme === b?.theme;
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
      last = result?.status === "applied" ? target : undefined;
      if (!same(next, target)) {
        schedule(200);
        return;
      }
      if (result?.status === "busy") {
        schedule(Math.min(5000, 600 * ++retries));
        return;
      }
      setUnavailable(result?.status !== "applied");
    };
    const measure = ({ width, height }: { width: number; height: number }) => {
      if (width < 1 || height < 1) return;
      const size = fixed ? { width: 1280, height: 800 } : desktopSize(width, height);
      const theme = preference === "system" ? (media?.matches ? "dark" : "light") : preference;
      const target = { ...size, theme };
      if (same(next, target)) return;
      next = target;
      retries = 0;
      schedule(250);
    };
    const change = () => measure(element.getBoundingClientRect());
    if (preference === "system") media?.addEventListener?.("change", change);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) measure(entry.contentRect);
    });
    observer.observe(element);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      media?.removeEventListener?.("change", change);
      observer.disconnect();
    };
  }, [sessionId, visible, connected, fixed, preference]);
  return { panel, viewport, unavailable, fullscreen, toggleFullscreen, fixed, setFixed };
};

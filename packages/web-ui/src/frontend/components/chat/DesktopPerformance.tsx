import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { SandboxDesktopStatus } from "../../../shared/browser-settings";
import { api } from "../../lib/api";
import { IconActionButton } from "../ui/IconActionButton";
import "./DesktopPerformance.css";

export const DesktopPerformance = ({ sessionId }: { sessionId: string }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [sample, setSample] = useState<SandboxDesktopStatus | null>();
  const [fps, setFps] = useState<number>();
  useEffect(() => {
    if (!open) return;
    setSample(undefined);
    setFps(undefined);
    const controller = new AbortController();
    void api<SandboxDesktopStatus>(
      "/sandbox-desktop/" + encodeURIComponent(sessionId) + "/status",
      { signal: controller.signal },
    )
      .catch(() => null)
      .then((value) => {
        if (!controller.signal.aborted) setSample(value);
      });
    const start = performance.now();
    let frames = 0;
    let handle: number;
    const tick = (now: number) => {
      frames++;
      if (now - start >= 1000) setFps(Math.round((1000 * frames) / (now - start)));
      else handle = window.requestAnimationFrame(tick);
    };
    handle = window.requestAnimationFrame(tick);
    return () => {
      controller.abort();
      window.cancelAnimationFrame(handle);
    };
  }, [open, sessionId]);
  return (
    <div
      className="desktop-performance"
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <IconActionButton
        label={t("sandboxPerformance")}
        icon="M3 18h18M5 15l5-6 4 4 5-9"
        tooltipPlacement="bottom"
        onClick={() => setOpen(!open)}
      />
      {open && (
        <output className="desktop-performance-sample">
          <span>
            {t("sandboxLocalUi")} {fps ?? "…"} FPS
          </span>
          {sample?.lastNavigationMs !== undefined && (
            <span>
              {t("sandboxLastNavigation")} {sample.lastNavigationMs} ms
            </span>
          )}
          {sample?.lastAction ? (
            <span>
              {sample.lastAction.name} {sample.lastAction.durationMs} ms
            </span>
          ) : (
            sample !== undefined && <span>{t("sandboxNoData")}</span>
          )}
        </output>
      )}
    </div>
  );
};

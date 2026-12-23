import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { SandboxDesktopStatus } from "../../../shared/browser-settings";
import { command } from "../../lib/api";
import { DesktopPerformance } from "./DesktopPerformance";
import { useDesktopViewport } from "./useDesktopViewport";
import { IconActionButton, sandboxDesktopIcon } from "../ui/IconActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import "./SandboxDesktopPanel.css";

type StreamPhase = "connecting" | "connected" | "disconnected";

const states = {
  watch: {
    label: "sandboxDesktopWatching",
    icon: "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  },
  control: { label: "sandboxDesktopControlling", icon: "M5 3l15 9-7 1 4 7-3 1-4-7-5 5Z" },
  connecting: { label: "sandboxDesktopConnecting", icon: "M12 3a9 9 0 1 0 9 9M12 7v5l3 2" },
  disconnected: {
    label: "sandboxDesktopDisconnected",
    icon: "M3 3l18 18M9 4h10a2 2 0 0 1 2 2v10M3 7v8a2 2 0 0 0 2 2h12M8 21h8m-4-4v4",
  },
} as const;

export const SandboxDesktopPanel = ({
  sessionId,
  visible,
}: {
  sessionId: string;
  visible: boolean;
}) => {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"watch" | "control">("watch");
  const [phase, setPhase] = useState<StreamPhase>("connecting");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [reloadNonce, setReloadNonce] = useState(0);
  const { panel, viewport, unavailable, fullscreen, toggleFullscreen, fixed, setFixed } =
    useDesktopViewport(sessionId, visible, phase === "connected" && !busy);
  const controllingRef = useRef(false);

  const releaseControl = useCallback(async () => {
    if (!controllingRef.current) return;
    controllingRef.current = false;
    setBusy(true);
    setError(undefined);
    try {
      await command<SandboxDesktopStatus>(`/sandbox-desktop/${sessionId}/release`, {});
      setMode("watch");
      setPhase("connecting");
    } catch (err) {
      controllingRef.current = true;
      setError(err);
    } finally {
      setBusy(false);
    }
  }, [sessionId]);

  const takeControl = useCallback(async () => {
    setBusy(true);
    setError(undefined);
    try {
      await command<SandboxDesktopStatus>(`/sandbox-desktop/${sessionId}/takeover`, {});
      controllingRef.current = true;
      setMode("control");
      setPhase("connecting");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }, [sessionId]);

  useEffect(() => {
    if (!visible) {
      setPhase("connecting");
    }
    if (!visible && controllingRef.current) {
      void releaseControl();
    }
  }, [visible, releaseControl]);

  useEffect(
    () => () => {
      if (controllingRef.current) {
        controllingRef.current = false;
        void command(`/sandbox-desktop/${sessionId}/release`, {}).catch(() => {});
      }
    },
    [sessionId],
  );

  useEffect(() => {
    if (!visible) return;
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== viewport.current?.querySelector("iframe")?.contentWindow
      )
        return;
      const data = event.data as { source?: string; type?: string } | null;
      if (data?.source !== "loop-sandbox-desktop") return;
      if (data.type === "connected") setPhase("connected");
      if (data.type === "disconnected") setPhase("disconnected");
      if (data.type === "error") setPhase("disconnected");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [visible, viewport]);

  const viewerSrc = visible
    ? `/api/sandbox-desktop/${encodeURIComponent(sessionId)}/viewer?mode=${mode}&v=${reloadNonce}`
    : undefined;

  const status = states[phase === "connected" ? mode : phase];
  const controlLabel = t(
    mode === "control" ? "sandboxDesktopReleaseControl" : "sandboxDesktopTakeControl",
  );
  const toggleControl = mode === "control" ? releaseControl : takeControl;

  return (
    <section
      ref={panel}
      data-fullscreen={fullscreen}
      className="sandbox-desktop-panel"
      aria-label={t("sandboxDesktop")}
    >
      <div className="sandbox-desktop-toolbar">
        <span className="sandbox-desktop-state" role="status" data-mode={mode} data-phase={phase}>
          <IconActionButton
            tooltipPlacement="bottom"
            label={t(status.label) + " · " + controlLabel}
            icon={status.icon}
            disabled={busy}
            onClick={toggleControl}
          />
        </span>
        <div className="sandbox-desktop-actions">
          {visible && phase === "connected" && <DesktopPerformance sessionId={sessionId} />}
          {phase === "disconnected" && (
            <IconActionButton
              tooltipPlacement="bottom"
              label={t("retry")}
              icon="M20 11a8 8 0 1 0-2 6M20 4v7h-7"
              disabled={busy}
              onClick={() => {
                setPhase("connecting");
                setReloadNonce((n) => n + 1);
              }}
            />
          )}
          <IconActionButton
            tooltipPlacement="bottom"
            label={fixed ? t("sandboxDesktopFit") : t("sandboxDesktopSize")}
            icon={fixed ? "M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6M7 8h10v8H7z" : sandboxDesktopIcon}
            onClick={() => setFixed(!fixed)}
          />
          <IconActionButton
            tooltipPlacement="bottom"
            label={t(fullscreen ? "sandboxDesktopExitFull" : "sandboxDesktopFull")}
            icon={
              fullscreen
                ? "M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6"
                : "M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"
            }
            onClick={() => void toggleFullscreen()}
          />
          <IconActionButton
            tooltipPlacement="bottom"
            label={controlLabel}
            icon={
              mode === "control" ? "M9 5l-6 6 6 6M3 11h11a7 7 0 0 1 7 7v1" : states.control.icon
            }
            disabled={busy}
            onClick={toggleControl}
          />
        </div>
      </div>
      <ErrorNotice error={error} />
      {unavailable && phase === "connected" && (
        <small className="sandbox-desktop-fallback">{t("sandboxDesktopFallback")}</small>
      )}
      <div ref={viewport} className="sandbox-desktop-viewport">
        {viewerSrc && (
          <iframe
            key={`${sessionId}:${mode}:${reloadNonce}`}
            className="sandbox-desktop-frame"
            title={t("sandboxDesktop")}
            src={viewerSrc}
          />
        )}
      </div>
    </section>
  );
};

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { SandboxDesktopStatus } from "../../../shared/browser-settings";
import { command } from "../../lib/api";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import "./SandboxDesktopPanel.css";

type StreamPhase = "connecting" | "connected" | "disconnected";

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
      if (event.origin !== window.location.origin) return;
      const data = event.data as { source?: string; type?: string } | null;
      if (data?.source !== "loop-sandbox-desktop") return;
      if (data.type === "connected") setPhase("connected");
      if (data.type === "disconnected") setPhase("disconnected");
      if (data.type === "error") setPhase("disconnected");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [visible]);

  const viewerSrc = visible
    ? `/api/sandbox-desktop/${encodeURIComponent(sessionId)}/viewer?mode=${mode}&v=${reloadNonce}`
    : undefined;

  const statusText =
    phase === "disconnected"
      ? t("sandboxDesktopDisconnected")
      : phase === "connecting"
        ? t("sandboxDesktopConnecting")
        : mode === "control"
          ? t("sandboxDesktopControlling")
          : t("sandboxDesktopWatching");

  return (
    <section className="sandbox-desktop-panel" aria-label={t("sandboxDesktop")}>
      <div className="sandbox-desktop-toolbar">
        <span className="sandbox-desktop-state" role="status" data-mode={mode} data-phase={phase}>
          <span className="sandbox-desktop-dot" aria-hidden="true" />
          <span>{statusText}</span>
        </span>
        <div className="sandbox-desktop-actions">
          {phase === "disconnected" && (
            <ActionButton
              className="ghost"
              disabled={busy}
              onClick={() => {
                setPhase("connecting");
                setReloadNonce((n) => n + 1);
              }}
            >
              {t("retry")}
            </ActionButton>
          )}
          {mode === "control" ? (
            <ActionButton disabled={busy} onClick={() => void releaseControl()}>
              {t("sandboxDesktopReleaseControl")}
            </ActionButton>
          ) : (
            <ActionButton className="primary" disabled={busy} onClick={() => void takeControl()}>
              {t("sandboxDesktopTakeControl")}
            </ActionButton>
          )}
        </div>
      </div>
      <ErrorNotice error={error} />
      <div className="sandbox-desktop-viewport">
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

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { SessionSnapshot } from "../../../shared/protocol";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { useSessions } from "../../state/session-store";
import { command } from "../../lib/api";
import { isNothingToCompact } from "../../lib/compaction-notice";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import "./SessionStatus.css";

export const SessionStatus = ({
  snapshot,
  connected,
}: {
  snapshot: SessionSnapshot;
  connected: boolean;
}) => {
  const { t } = useTranslation();
  const action = useAsyncAction();
  const online = useOnlineStatus();
  const [delayedSession, setDelayedSession] = useState<string>();
  useEffect(() => {
    setDelayedSession(undefined);
    if (connected) return;
    const timer = setTimeout(() => setDelayedSession(snapshot.sessionId), 2_000);
    return () => clearTimeout(timer);
  }, [connected, snapshot.sessionId]);
  const showConnection = !connected && (!online || delayedSession === snapshot.sessionId);
  const { canResume, error: runError, outcome, contextBudget } = snapshot.state;
  const commandError = snapshot.commandError;
  const error = [
    canResume || (outcome === "error" && commandError === runError) ? undefined : commandError,
    canResume || outcome === "error" ? undefined : runError,
    !canResume &&
    !snapshot.state.hasPendingSave &&
    outcome === "error" &&
    contextBudget?.fits === false
      ? t("compaction.overBudget", {
          reason: contextBudget.compactionFailure
            ? t(`compaction.${contextBudget.compactionFailure}`)
            : "",
          recovery: snapshot.state.compactionAvailable ? t("compaction.tryManual") : "",
          used: contextBudget.estimatedInputTokens,
          limit: contextBudget.inputLimit,
        })
      : undefined,
    action.error,
  ].find((candidate) => candidate && !isNothingToCompact(candidate));

  const { compactionWarning } = snapshot.state;
  const warning =
    compactionWarning &&
    snapshot.operation !== "compact" &&
    (outcome === "idle" || outcome === "success")
      ? t("compaction.retained", { reason: t(`compaction.${compactionWarning}`) })
      : undefined;

  if (!showConnection && !error && !warning && !snapshot.state.hasPendingSave) return null;

  return (
    <div className="session-status" role="status">
      {showConnection && (
        <div className={online ? "session-reconnecting" : undefined}>
          <span>{t(online ? "reconnecting" : "connectionOffline")}</span>
          <ActionButton
            disabled={!online}
            onClick={() => useSessions.getState().resync(snapshot.sessionId)}
          >
            {t("retry")}
          </ActionButton>
        </div>
      )}
      <ErrorNotice
        key={snapshot.sessionId}
        error={error ?? warning}
        informational={!error}
        dismissible
      />
      {snapshot.state.hasPendingSave && (
        <div>
          {t("pendingSave")}
          <ActionButton
            disabled={action.pending || snapshot.operation !== "idle" || !connected}
            onClick={() =>
              void action.run(() => command("/sessions/" + snapshot.sessionId + "/flush"))
            }
          >
            {t("retrySave")}
          </ActionButton>
        </div>
      )}
    </div>
  );
};

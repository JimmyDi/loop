import { useContext } from "react";
import { useTranslation } from "react-i18next";

import type { SessionSnapshot, SessionSummary } from "../../../shared/protocol";
import { HeadlessBrowserSessions } from "../../hooks/useHeadlessBrowserSessions";
import { SessionPlanBadge } from "./SessionPlanBadge";
import "../ui/SessionStatusBadge.css";
import "./SessionActivity.css";

export const SessionActivity = ({
  session,
  snapshot,
  waiting,
  generating,
}: {
  session: SessionSummary;
  snapshot?: SessionSnapshot;
  waiting: boolean;
  generating: boolean;
}) => {
  const { t } = useTranslation();
  const browser = useContext(HeadlessBrowserSessions).find(({ id }) => id === session.id);
  const isSandbox = browser?.engine === "sandbox";
  const browserLabel =
    browser && t((isSandbox ? "sandboxDesktopStatus." : "headlessBrowserStatus.") + browser.status);
  return (
    <>
      {!waiting && <SessionPlanBadge session={session} snapshot={snapshot} />}
      {generating && !waiting && snapshot?.state.planning?.mode !== "plan" && (
        <span
          className="session-list-spinner"
          role="img"
          aria-label={t("looping", "Looping...")}
          title={t("looping", "Looping...")}
        />
      )}
      {browserLabel && browser?.status !== "error" && (
        <span className="session-status-badge" role="status" title={browserLabel}>
          {t(isSandbox ? "sandboxDesktop" : "browsing")}
        </span>
      )}
    </>
  );
};

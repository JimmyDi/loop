import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { SessionSummary } from "../../../shared/protocol";
import type { PendingScheduleSession } from "../../hooks/useManualScheduleSessions";
import { ActionButton } from "../ui/ActionButton";
import { SessionItem } from "./SessionItem";
import "./SessionList.css";

export const SessionList = ({
  sessions,
  pinned = false,
  hidden = false,
  pending = [],
}: {
  sessions: SessionSummary[];
  pinned?: boolean;
  hidden?: boolean;
  pending?: PendingScheduleSession[];
}) => {
  const { t } = useTranslation();
  const [visibleCount, setVisibleCount] = useState(5);
  if (hidden) return null;
  const unpinned = sessions.filter((session) => pinned === Boolean(session.pinnedAt));

  const waiting = pending.filter(
    (item) => !sessions.some((session) => session.id === item.sessionId),
  );

  return (
    <ul className="session-list">
      {waiting.map((item) => {
        const queued = item.status === "queued";
        const busy = !item.status || item.status === "running";
        return (
          <li key={item.requestId} className="session-item">
            <div
              className="session-item-open session-pending"
              data-status={item.status ?? "submitting"}
              title={queued ? t("scheduleQueuedHint") : undefined}
            >
              <span className="session-list-title">{item.name}</span>
              {queued && (
                <span
                  className="session-list-queued"
                  role="img"
                  aria-label={t("scheduleStatus_queued")}
                  title={t("scheduleQueuedHint")}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 7v5l3 2" />
                  </svg>
                </span>
              )}
              {busy && (
                <span
                  className="session-list-spinner"
                  role="img"
                  aria-label={t(
                    item.status ? "scheduleStatus_" + item.status : "scheduleSubmitting",
                  )}
                />
              )}
            </div>
          </li>
        );
      })}
      {!waiting.length && !sessions.length && <li className="session-empty">{t("noSessions")}</li>}
      {unpinned.slice(0, visibleCount).map((session) => (
        <SessionItem key={session.id} session={session} />
      ))}
      {unpinned.length > visibleCount && (
        <li className="session-list-more">
          <ActionButton
            className="session-show-more ghost"
            onClick={() => setVisibleCount((count) => Math.min(count + 10, unpinned.length))}
          >
            {t("showMoreSessions")}
          </ActionButton>
        </li>
      )}
    </ul>
  );
};

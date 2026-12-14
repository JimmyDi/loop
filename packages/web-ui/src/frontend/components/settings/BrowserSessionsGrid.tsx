import { useTranslation } from "react-i18next";

import type { HeadlessBrowserSession } from "../../../shared/browser-settings";
import { browserTakeControlIcon, IconActionButton } from "../ui/IconActionButton";
import "./BrowserSessionsGrid.css";

const countdown = (closesAt: number, now: number) => {
  const seconds = Math.max(0, Math.ceil((closesAt - now) / 1000));
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};

export const BrowserSessionsGrid = ({
  labelId,
  sessions,
  now,
  busy,
  openMessage,
  takeControl,
  close,
}: {
  labelId: string;
  sessions: HeadlessBrowserSession[];
  now: number;
  busy: boolean;
  openMessage(session: HeadlessBrowserSession): void;
  takeControl(session: HeadlessBrowserSession): void;
  close(session: HeadlessBrowserSession, logout: boolean): void;
}) => {
  const { t } = useTranslation();
  return (
    <div className="browser-sessions-scroll" role="region" aria-labelledby={labelId} tabIndex={0}>
      <table className="browser-sessions-grid" aria-labelledby={labelId}>
        <thead>
          <tr>
            <th scope="col">{t("browserSessionChat")}</th>
            <th scope="col">{t("browserSessionTabs")}</th>
            <th scope="col">{t("browserSessionStatus")}</th>
            <th scope="col">{t("browserSessionActions")}</th>
          </tr>
        </thead>
        <tbody>
          {sessions.length === 0 && (
            <tr>
              <td className="browser-sessions-empty" colSpan={4}>
                <div className="browser-sessions-empty-content">
                  <svg
                    width="40"
                    height="40"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <rect x="3" y="4" width="18" height="16" rx="3" />
                    <path d="M3 9h18M6.5 6.5h.01m3 0h.01" />
                  </svg>
                  <span>{t("browserNoSessions")}</span>
                </div>
              </td>
            </tr>
          )}
          {sessions.map((session) => {
            const locked = busy || session.status === "closing" || session.status === "logout";
            const label = session.prompt ?? session.title ?? t("newSession");
            const actions = [
              {
                label: t("browserTakeover"),
                icon: browserTakeControlIcon,
                disabled: locked || !session.tabs || session.status === "error",
                run: () => takeControl(session),
              },
              {
                label: t("browserCloseSession"),
                icon: "m6 6 12 12M18 6 6 18",
                disabled: locked,
                run: () => close(session, false),
              },
              {
                label: t("browserLogout"),
                icon: "M9 20 4 15a2 2 0 0 1 0-3l8-8a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-8 8H9Zm-1-12 8 8m-4 4h9",
                disabled: locked,
                run: () => close(session, true),
              },
            ];
            return (
              <tr key={session.id}>
                <th scope="row">
                  <a
                    className="browser-sessions-prompt"
                    title={label}
                    href={
                      "#" +
                      encodeURIComponent(
                        session.id +
                          (session.promptMessageIndex === undefined
                            ? ""
                            : ":" + session.promptMessageIndex),
                      )
                    }
                    onClick={(event) => {
                      event.preventDefault();
                      openMessage(session);
                    }}
                  >
                    {label}
                  </a>
                </th>
                <td>{t("browserTabs", { count: session.tabs })}</td>
                <td>
                  <span className="browser-sessions-status">
                    {session.status === "idle" && session.closesAt
                      ? t("browserCountdown", { time: countdown(session.closesAt, now) })
                      : t("browserStatus." + session.status)}
                  </span>
                  {session.reason && <small>{t("browserSwitchReason." + session.reason)}</small>}
                  {session.error && <small>{t("browserSessionError." + session.error)}</small>}
                </td>
                <td>
                  <div className="browser-sessions-actions">
                    {actions.map(({ label, icon, disabled, run }) => (
                      <IconActionButton
                        key={label}
                        label={label}
                        icon={icon}
                        disabled={disabled}
                        onClick={run}
                      />
                    ))}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

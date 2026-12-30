import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  remoteAccessSteps,
  type RemoteAccessCommand,
  type RemoteAccessStep,
} from "../../../shared/remote-access";
import type { TunnelReadiness } from "../../hooks/useRemoteDevices";
import { useRemoteAccess } from "../../hooks/useRemoteAccess";
import { ActionButton } from "../ui/ActionButton";
import { RemoteAccessInfo } from "./RemoteAccessInfo";
import { RemoteAccessIssue } from "./RemoteAccessIssue";
import { RemoteAccessMarker } from "./RemoteAccessMarker";
import { RemoteCliProgress } from "./RemoteCliProgress";
import { remoteAccessErrorStep } from "./remote-access-error";
import { remoteAccessIcons } from "./remote-access-icons";
import { remoteAccessProgress } from "./remote-access-progress";
import "../../i18n/remote";
import "./RemoteAccessSettings.css";

export const RemoteAccessSettings = ({
  children,
}: {
  children?: (connected: TunnelReadiness) => ReactNode;
}) => {
  const { t } = useTranslation();
  const { query, execute, checking, pending, error } = useRemoteAccess();
  const [requested, setRequested] = useState<RemoteAccessCommand>();
  const [requestStep, setRequestStep] = useState<RemoteAccessStep>();
  const run = async (step: RemoteAccessStep, action: RemoteAccessCommand) => {
    setRequested(action);
    setRequestStep(step);
    try {
      await execute(action);
    } finally {
      setRequested(undefined);
    }
  };
  const status = query.data;
  const blocked = checking || pending || query.isError || !status?.supported;
  const progress = remoteAccessProgress(status, requested, requestStep);
  const { phase, active, connected, installing, accountActivity, activities } = progress;
  const { current, busyStep, canDisconnect, retryDisconnect } = progress;
  const installTitle = status?.installed ? "uninstall" : "install";
  const accountAction = status?.signedIn || accountActivity === "signing-out" ? "logout" : "login";
  const errorStep = remoteAccessErrorStep(status);
  const errorMessage = retryDisconnect
    ? "remote.disconnectUnsaved"
    : "remote.errors." + (status?.supported === false ? "unsupported_platform" : status?.error);
  const tunnelAction = retryDisconnect ? "retryDisconnect" : "disconnect";
  const setupDisabled = blocked || active || retryDisconnect;
  const controls = {
    install: {
      title: installTitle,
      complete: !!status?.installed,
      actions: [{ action: installTitle, label: installTitle, disabled: setupDisabled }],
    },
    login: {
      title: accountAction,
      complete: !!status?.signedIn,
      actions: [
        {
          action: accountAction,
          label: accountAction,
          disabled:
            accountAction === "logout"
              ? blocked || (active && !connected)
              : setupDisabled || !status?.installed,
        },
      ],
    },
    start: {
      title: canDisconnect ? tunnelAction : "start",
      complete: connected,
      actions: [
        canDisconnect
          ? {
              action: "stop" as const,
              label: tunnelAction,
              disabled: checking || pending || phase === "stopping",
            }
          : {
              action: "start" as const,
              label: "start",
              disabled: setupDisabled || !status?.signedIn,
            },
      ],
    },
  } as const;

  return (
    <div className="remote-access-settings">
      <header className="remote-access-header">
        <h3 className="settings-section-title">{t("remoteAccess")}</h3>
        <RemoteAccessInfo />
      </header>
      <ol className="remote-access-steps" aria-label={t("remote.steps")}>
        {remoteAccessSteps.map((id, index) => {
          const step = controls[id];
          const loading = (checking && status?.supported !== false) || busyStep === id;
          const failed = !!status?.failedSteps?.includes(id) || (query.isError && step.complete);
          return (
            <li key={id} data-complete={step.complete && !loading && !failed}>
              <RemoteAccessMarker complete={step.complete} loading={loading} failed={failed} />
              <div className="remote-access-step-content">
                <div className="remote-access-step-heading">
                  <span className="remote-access-step-number">
                    {t("remote.step", { number: index + 1 })}
                  </span>
                  <div className="remote-access-step-title">
                    <div className="remote-access-actions">
                      {step.actions.map(({ action, label, disabled }) => (
                        <span
                          className="remote-access-action"
                          key={action}
                          title={t("remote." + label)}
                        >
                          <ActionButton
                            className="icon ghost"
                            aria-label={t("remote." + label)}
                            title={t("remote." + label)}
                            disabled={disabled}
                            onClick={() => void run(id, action)}
                          >
                            <svg
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d={remoteAccessIcons[action]} />
                            </svg>
                          </ActionButton>
                        </span>
                      ))}
                    </div>
                    <h4 title={t("remote." + step.title)}>{t("remote." + step.title)}</h4>
                    {activities[id] && <RemoteCliProgress activity={activities[id]} />}
                    {id === "install" && installing && (
                      <RemoteCliProgress
                        download={status?.download}
                        onTogglePause={() =>
                          void run(id, status?.download?.paused ? "resume" : "pause")
                        }
                        onCancel={() => void run(id, "stop")}
                        controlsDisabled={checking || pending}
                        pauseDisabled={!status?.download}
                      />
                    )}
                    {errorStep === id && (
                      <RemoteAccessIssue
                        message={errorMessage}
                        warning={status?.supported === false}
                      />
                    )}
                    {!!error && requestStep === id && (
                      <RemoteAccessIssue message="remote.requestFailed" warning />
                    )}
                  </div>
                </div>
                <div className="remote-access-step-detail">
                  {active &&
                    !connected &&
                    current === id &&
                    id !== "login" &&
                    !activities[id] &&
                    !(id === "install" && installing) && (
                      <p role="status" className="remote-access-progress">
                        {t("remote.phases." + phase)}
                      </p>
                    )}
                </div>
              </div>
            </li>
          );
        })}
        {children?.(checking || pending || query.isError ? "checking" : connected)}
      </ol>
      {!!query.error && <RemoteAccessIssue message="remote.requestFailed" warning />}
      {query.isError && (
        <ActionButton disabled={query.isFetching} onClick={() => void query.refetch()}>
          {t("retry")}
        </ActionButton>
      )}
    </div>
  );
};

import { useTranslation } from "react-i18next";

import { ActionButton } from "../ui/ActionButton";
import { resourceActionIcons } from "./resource-action-icons";
import type { VoiceResourceActionsProps } from "./voice-resource-actions-types";
import "./VoiceResourceActions.css";

export const VoiceResourceActions = ({
  status,
  profile,
  disabled,
  pending,
  active,
  loaded,
  retryStatus,
  cancellable = active,
  execute,
}: VoiceResourceActionsProps) => {
  const { t } = useTranslation();
  const unavailable = status?.engineAvailable === false;
  const paused = status?.phase === "paused";
  const installed = !paused && status?.installed === true && status.ttsInstalled === true;
  const blocked = disabled || pending || active || !loaded;
  const install = () => void execute({ action: "install", profile: "conversation" });
  const actions: { label: string; path: string; disabled: boolean; onClick: () => void }[] = [];
  if (retryStatus) {
    actions.push({
      label: "retry",
      path: resourceActionIcons.retry,
      disabled: retryStatus.fetching || pending,
      onClick: () => retryStatus.refetch(),
    });
  } else if (!installed || !active) {
    const retry = status?.phase === "error" && !unavailable && !active;
    const label = retry ? "retry" : installed ? "repair" : "install";
    actions.push({
      label,
      path: resourceActionIcons[label === "install" ? "download" : label],
      disabled: blocked || paused || unavailable,
      onClick: install,
    });
  }
  if (installed) {
    actions.push({
      label: "uninstall",
      path: resourceActionIcons.uninstall,
      disabled: blocked,
      onClick: () => void execute({ action: "uninstall", profile }),
    });
  }
  if (paused && !retryStatus) {
    actions.push({
      label: "resumeInstall",
      path: resourceActionIcons.resume,
      disabled: blocked || unavailable,
      onClick: install,
    });
  }
  if (active && cancellable) {
    actions.push({
      label: "cancel",
      path: resourceActionIcons.cancel,
      disabled: disabled || pending,
      onClick: () => void execute({ action: "cancel", profile }),
    });
  }
  return (
    <div className="voice-settings-actions">
      {actions.map(({ onClick, label, disabled: inactive, path }) => (
        <span className="voice-settings-action" title={t("voice." + label)} key={label}>
          <ActionButton
            className="icon ghost"
            aria-label={t("voice." + label)}
            title={t("voice." + label)}
            disabled={inactive}
            onClick={onClick}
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
              <path d={path} />
            </svg>
          </ActionButton>
        </span>
      ))}
    </div>
  );
};

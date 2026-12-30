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
  cancellable = active,
  execute,
}: VoiceResourceActionsProps) => {
  const { t } = useTranslation();
  const unavailable = status?.engineAvailable === false;
  const paused = status?.phase === "paused";
  const installed = !paused && status?.installed === true && status.ttsInstalled === true;
  const blocked = disabled || pending || active || !loaded;
  const actions = [
    ...(installed && !active
      ? [
          {
            action: "install" as const,
            label: "repair",
            disabled: blocked || unavailable,
            path: resourceActionIcons.repair,
          },
        ]
      : []),
    {
      action: installed ? "uninstall" : "install",
      label: installed ? "uninstall" : "install",
      disabled: blocked || paused || (!installed && unavailable),
      path: installed ? resourceActionIcons.uninstall : resourceActionIcons.download,
    },
    ...(paused
      ? [
          {
            action: "install" as const,
            label: "resumeInstall",
            disabled: blocked || unavailable,
            path: resourceActionIcons.resume,
          },
        ]
      : []),
    ...(active && cancellable
      ? [
          {
            action: "cancel" as const,
            label: "cancel",
            disabled: disabled || pending,
            path: resourceActionIcons.cancel,
          },
        ]
      : []),
  ] as const;
  return (
    <div className="voice-settings-actions">
      {actions.map(({ action, label, disabled: inactive, path }) => (
        <span className="voice-settings-action" title={t("voice." + label)} key={label}>
          <ActionButton
            className="icon ghost"
            aria-label={t("voice." + label)}
            title={t("voice." + label)}
            disabled={inactive}
            onClick={() =>
              void execute({ action, profile: action === "install" ? "conversation" : profile })
            }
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

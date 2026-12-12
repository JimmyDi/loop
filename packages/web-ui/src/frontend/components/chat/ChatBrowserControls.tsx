import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useHeadlessBrowserSessions } from "../../hooks/useHeadlessBrowserSessions";
import { BrowserControl } from "../settings/BrowserControl";
import { ActionButton } from "../ui/ActionButton";
import {
  browserTakeControlIcon,
  IconActionButton,
  sandboxDesktopIcon,
} from "../ui/IconActionButton";
import { Modal } from "../ui/Modal";
import "../ui/SessionStatusBadge.css";
import "./ChatBrowserControls.css";

export const ChatBrowserControls = ({
  sessionId,
  onOpenDesktop,
}: {
  sessionId: string;
  onOpenDesktop?: () => void;
}) => {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<{ tabId?: string }>();
  const { data } = useHeadlessBrowserSessions();
  const session = data?.find(({ id }) => id === sessionId);
  const isSandbox = session?.engine === "sandbox";
  const tabs =
    session?.tabs.flatMap((tab, index) =>
      tab.site ? [{ id: tab.id, site: tab.site, number: index + 1 }] : [],
    ) ?? [];
  const canTakeControl = Boolean(session?.canTakeControl && tabs.length);
  const finish = () => setDialog(undefined);

  return (
    <>
      {session && isSandbox && (
        <div className="chat-browser-controls">
          <IconActionButton
            label={t("sandboxDesktopOpen")}
            icon={sandboxDesktopIcon}
            disabled={!onOpenDesktop || session.status === "error"}
            tooltipPlacement="bottom"
            onClick={() => onOpenDesktop?.()}
          />
        </div>
      )}
      {session && !isSandbox && (
        <div className="chat-browser-controls">
          <span
            className="session-status-badge"
            role="status"
            title={t("headlessBrowserStatus." + session.status)}
          >
            {t("browsing")}
          </span>
          <IconActionButton
            label={t("browserTakeover")}
            icon={browserTakeControlIcon}
            disabled={!canTakeControl}
            tooltipPlacement="bottom"
            onClick={() => setDialog(tabs.length === 1 ? { tabId: tabs[0].id } : {})}
          />
        </div>
      )}
      {dialog && (
        <Modal
          title={t("browserTakeover")}
          headerAside={
            dialog.tabId && (
              <p className="headless-browser-dialog-hint">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 11v5m0-8h.01" />
                </svg>
                <span>{t("browserControlHint")}</span>
              </p>
            )
          }
          closeLabel={t("close")}
          className={dialog.tabId ? "headless-browser-dialog" : undefined}
          onClose={finish}
        >
          {dialog.tabId ? (
            <BrowserControl id={sessionId} tabId={dialog.tabId} onDone={finish} inDialog />
          ) : (
            <div className="chat-browser-tabs">
              <p>{t(canTakeControl ? "headlessBrowserChooseTab" : "headlessBrowserNoTabs")}</p>
              {canTakeControl &&
                tabs.map((tab) => (
                  <ActionButton key={tab.id} onClick={() => setDialog({ tabId: tab.id })}>
                    {t("headlessBrowserTab", { number: tab.number })} · {tab.site}
                  </ActionButton>
                ))}
            </div>
          )}
        </Modal>
      )}
    </>
  );
};

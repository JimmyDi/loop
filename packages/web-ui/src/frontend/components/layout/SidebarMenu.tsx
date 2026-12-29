import { useId } from "react";
import { useTranslation } from "react-i18next";

import { useComposerMenu } from "../../hooks/useComposerMenu";
import { hasDesktopBrowser } from "../../lib/desktop-browser";
import { isRemoteClient } from "../../lib/remote-session";
import { feedbackIssueUrl } from "../../lib/feedback-issue";
import { ActionButton } from "../ui/ActionButton";
import { SettingsIcon } from "../ui/SettingsIcon";
import "./SidebarMenu.css";

export const SidebarMenu = ({
  onOpenSettings,
  active = false,
  closeDrawer,
}: {
  onOpenSettings(): void;
  active?: boolean;
  closeDrawer?(): void;
}) => {
  const { t } = useTranslation();
  const menu = useComposerMenu(false, false);
  const id = useId();
  const navigate: typeof menu.navigate = (event) => {
    if (closeDrawer && event.key === "Tab") return;
    menu.navigate(event);
  };
  const select = () => {
    menu.close(!closeDrawer);
    closeDrawer?.();
  };

  return (
    <div
      className="sidebar-menu"
      ref={menu.root}
      onKeyDown={(event) => {
        // The host update button also participates in the open menu's tab order.
        if (menu.page && event.key === "Escape") menu.navigate(event);
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          menu.close(false);
      }}
    >
      <ActionButton
        ref={menu.trigger}
        className="sidebar-menu-trigger ghost"
        aria-label={t("settings")}
        title={t("settings")}
        data-active={active}
        aria-haspopup="menu"
        aria-expanded={!!menu.page}
        aria-controls={menu.page ? id : undefined}
        onClick={() => (menu.page ? menu.close() : menu.open("main"))}
        onKeyDown={(event) => {
          if (["ArrowUp", "ArrowDown"].includes(event.key)) {
            event.preventDefault();
            menu.open("main");
          } else if (menu.page) {
            navigate(event);
          }
        }}
      >
        <SettingsIcon />
        <span className="sidebar-menu-label">{t("settings")}</span>
      </ActionButton>
      {/* Desktop appends its update button to this selector when navigation moves. */}
      {closeDrawer && hasDesktopBrowser() && <span className="navigation-bar" />}
      {menu.page && (
        <div
          id={id}
          ref={menu.panel}
          className="sidebar-menu-panel"
          role="menu"
          aria-label={t("settings")}
          onKeyDown={navigate}
        >
          {!isRemoteClient() && (
            <button
              type="button"
              role="menuitem"
              tabIndex={closeDrawer ? 0 : -1}
              onFocus={() => {
                // The menu focuses its first item on open. Retry on selection if preloading fails.
                void import("../settings/SettingsPanel").catch(() => {});
              }}
              onClick={() => {
                onOpenSettings();
                select();
              }}
            >
              <SettingsIcon />
              {t("settings")}
            </button>
          )}
          <a
            role="menuitem"
            tabIndex={closeDrawer ? 0 : -1}
            href={feedbackIssueUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={select}
          >
            <svg viewBox="-2 -2 28 28" aria-hidden="true">
              <path d="m22 2-7 20-4-9-9-4 20-7Z" />
              <path d="M22 2 11 13" />
            </svg>
            {t("feedback")}
          </a>
        </div>
      )}
    </div>
  );
};

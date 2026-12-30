import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { useProjectMenu } from "../../hooks/useProjectMenu";
import "./PanelTabs.css";

export const PanelTabs = <T,>({
  tabs,
  active,
  select,
  closeTabs,
  renderIcon,
  onNew,
  view,
}: {
  tabs: { id: string; title: string; content: T }[];
  active?: string;
  select(id: string): void;
  closeTabs(ids: readonly string[]): void;
  renderIcon?(content: T): ReactNode;
  onNew?(): void;
  view?: { full: boolean; toggle(): void };
}) => {
  const { t } = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<{ id: string; point: { x: number; y: number } }>();
  const menu = useProjectMenu<HTMLDivElement>(target?.point, "left", { focusMenu: false });
  const targetIndex = tabs.findIndex((tab) => tab.id === target?.id);
  const menuTab = targetIndex < 0 ? undefined : tabs[targetIndex];
  const setMenuOpen = menu.setOpen;

  useEffect(() => {
    if (!menuTab) setMenuOpen(false);
  }, [menuTab, setMenuOpen]);

  const openMenu = (id: string, trigger: HTMLDivElement, point: { x: number; y: number }) => {
    menu.trigger.current = trigger;
    setTarget({ id, point });
    menu.setOpen(true);
  };
  const actions = menuTab
    ? ([
        ["close", [menuTab]],
        ["closeOtherPanelTabs", tabs.filter((tab) => tab.id !== menuTab.id)],
        ["closePanelTabsToRight", tabs.slice(targetIndex + 1)],
        ["closeAllPanelTabs", tabs.length > 1 ? tabs : []],
      ] as const)
    : [];
  const choose = (closing: readonly { id: string }[]) => {
    if (!closing.length) return;
    menu.close(false);
    closeTabs(closing.map((tab) => tab.id));
  };
  return (
    <>
      <div role="tablist" aria-label={t("panelTabs")} ref={list}>
        {tabs.map((tab, index) => (
          <div
            className="workspace-panel-tab"
            data-active={tab.id === active}
            key={tab.id}
            onContextMenu={(event) => {
              if (event.button !== 2 && !(event.ctrlKey && event.button === 0)) return;
              const trigger = event.currentTarget.querySelector<HTMLDivElement>('[role="tab"]');
              if (!trigger) return;
              event.preventDefault();
              openMenu(tab.id, trigger, { x: event.clientX, y: event.clientY });
            }}
          >
            <div
              role="tab"
              id={"panel-tab-" + index}
              aria-controls={"panel-content-" + index}
              aria-selected={tab.id === active}
              aria-haspopup="menu"
              aria-expanded={menu.open && menuTab?.id === tab.id}
              tabIndex={tab.id === active ? 0 : -1}
              onClick={() => select(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  select(tab.id);
                  return;
                }
                const next =
                  event.key === "ArrowRight"
                    ? (index + 1) % tabs.length
                    : event.key === "ArrowLeft"
                      ? (index + tabs.length - 1) % tabs.length
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? tabs.length - 1
                          : undefined;
                if (next !== undefined) {
                  event.preventDefault();
                  select(tabs[next]!.id);
                  list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
                }
              }}
            >
              {renderIcon?.(tab.content)}
              <span title={tab.title}>{tab.title}</span>
            </div>
            <button
              type="button"
              className="workspace-panel-tab-close"
              aria-label={t("closePanelTab", { title: tab.title })}
              onClick={() => closeTabs([tab.id])}
            >
              ×
            </button>
          </div>
        ))}
        {menu.open &&
          menuTab &&
          createPortal(
            <div
              ref={menu.panel}
              className="workspace-panel-tab-menu"
              style={menu.position}
              role="menu"
              aria-label={t("panelTabOptions", { title: menuTab.title })}
              onContextMenu={(event) => event.preventDefault()}
            >
              {actions.map(([label, closing]) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={!closing.length}
                  onClick={() => choose(closing)}
                >
                  <span aria-hidden="true">×</span>
                  {t(label)}
                </button>
              ))}
            </div>,
            document.body,
          )}
      </div>
      {onNew && (
        <button
          type="button"
          className="workspace-panel-tab-new"
          aria-label={t("newPanelTab")}
          title={t("newPanelTab")}
          onClick={onNew}
        >
          <span aria-hidden="true">+</span>
        </button>
      )}
      {view && (
        <button
          type="button"
          className="workspace-panel-tab-new workspace-panel-view"
          aria-label={t(view.full ? "browser.splitView" : "browser.fullView")}
          title={t(view.full ? "browser.splitView" : "browser.fullView")}
          onClick={view.toggle}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            width="16"
            height="16"
            aria-hidden="true"
          >
            <path
              d={
                view.full
                  ? "M4 10h6V4m4 0v6h6M4 14h6v6m4 0v-6h6"
                  : "M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6"
              }
            />
          </svg>
        </button>
      )}
    </>
  );
};

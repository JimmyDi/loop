import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
}: {
  tabs: { id: string; title: string; content: T }[];
  active?: string;
  select(id: string): void;
  closeTabs(ids: readonly string[]): void;
  renderIcon?(content: T): ReactNode;
  onNew?(): void;
}) => {
  const { t } = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<{ id: string; point?: { x: number; y: number } }>();
  const menu = useProjectMenu<HTMLDivElement>(target?.point, "left");
  const targetIndex = tabs.findIndex((tab) => tab.id === target?.id);
  const menuTab = targetIndex < 0 ? undefined : tabs[targetIndex];
  const focusAfterClose = useRef(false);
  const setMenuOpen = menu.setOpen;

  useEffect(() => {
    if (!menuTab) setMenuOpen(false);
  }, [menuTab, setMenuOpen]);

  useLayoutEffect(() => {
    if (!focusAfterClose.current) return;
    focusAfterClose.current = false;
    list.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [tabs]);

  const openMenu = (id: string, trigger: HTMLDivElement, point?: { x: number; y: number }) => {
    menu.trigger.current = trigger;
    setTarget({ id, point });
    menu.setOpen(true);
  };
  const actions = menuTab
    ? ([
        ["close", [menuTab], "W"],
        ["closeOtherPanelTabs", tabs.filter((tab) => tab.id !== menuTab.id), "O"],
        ["closePanelTabsToRight", tabs.slice(targetIndex + 1)],
        ["closeAllPanelTabs", tabs],
      ] as const)
    : [];
  const choose = (closing: readonly { id: string }[]) => {
    if (!closing.length) return;
    menu.close(false);
    focusAfterClose.current = true;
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
                if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                  event.preventDefault();
                  openMenu(tab.id, event.currentTarget);
                  return;
                }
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
              tabIndex={-1}
              aria-label={t("panelTabOptions", { title: menuTab.title })}
              onContextMenu={(event) => event.preventDefault()}
              onBlur={(event) => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                  menu.close(false);
                }
              }}
              onKeyDown={(event) => {
                const action = actions.find(
                  ([, , shortcut]) => shortcut === event.key.toUpperCase(),
                );
                if (action && !event.altKey && !event.ctrlKey && !event.metaKey) {
                  event.preventDefault();
                  choose(action[1]);
                  return;
                }
                menu.navigate(event);
              }}
            >
              {actions.map(([label, closing, shortcut]) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={!closing.length}
                  aria-keyshortcuts={shortcut}
                  onClick={() => choose(closing)}
                >
                  <span aria-hidden="true">×</span>
                  {t(label)}
                  {shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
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
    </>
  );
};

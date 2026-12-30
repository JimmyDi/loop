import { useCallback } from "react";

import {
  disposePanelTab,
  emptyPanel,
  updatePanelTabs,
  usePanelTabsStore,
} from "../state/panel-tabs-store";
import type { PanelTab } from "../state/panel-tabs-store";

export const usePanelTabs = (scope: string) => {
  const panel = usePanelTabsStore((state) => state.panels[scope] ?? emptyPanel);
  const add = useCallback(
    (tab: PanelTab) =>
      updatePanelTabs(scope, (state) => ({
        ...state,
        open: true,
        active: tab.id,
        tabs: state.tabs.some((item) => item.id === tab.id) ? state.tabs : [...state.tabs, tab],
      })),
    [scope],
  );
  const closeTabs = (ids: readonly string[]) =>
    updatePanelTabs(scope, (state) => {
      const closing = new Set(ids);
      const tabs = state.tabs.filter((tab) => !closing.has(tab.id));
      if (tabs.length === state.tabs.length) return state;
      const removed = state.tabs.filter((tab) => closing.has(tab.id));
      removed.forEach(disposePanelTab);
      const activeIndex = state.tabs.findIndex((tab) => tab.id === state.active);
      const previous = state.tabs
        .slice(0, Math.max(0, activeIndex))
        .findLast((tab) => !closing.has(tab.id));
      return {
        ...state,
        tabs,
        active:
          state.active && closing.has(state.active) ? (previous ?? tabs[0])?.id : state.active,
      };
    });
  return {
    ...panel,
    toggleFull: () => updatePanelTabs(scope, (state) => ({ ...state, full: !state.full })),
    toggle: () => updatePanelTabs(scope, (state) => ({ ...state, open: !state.open, full: false })),
    hide: () => updatePanelTabs(scope, (state) => ({ ...state, open: false, full: false })),
    add,
    reveal: (id: string) =>
      updatePanelTabs(scope, (state) =>
        state.tabs.some((tab) => tab.id === id) ? { ...state, active: id, open: true } : state,
      ),
    select: (id: string) =>
      updatePanelTabs(scope, (state) =>
        state.tabs.some((tab) => tab.id === id) ? { ...state, active: id } : state,
      ),
    rename: (id: string, title: string, url?: string) =>
      updatePanelTabs(scope, (state) => ({
        ...state,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== id) return tab;
          const content =
            url && tab.content.kind === "browser" ? { ...tab.content, url } : tab.content;
          return { ...tab, title, content };
        }),
      })),
    close: (id: string) => closeTabs([id]),
    closeTabs,
  };
};

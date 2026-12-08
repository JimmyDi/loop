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
    toggle: () => updatePanelTabs(scope, (state) => ({ ...state, open: !state.open })),
    hide: () => updatePanelTabs(scope, (state) => ({ ...state, open: false })),
    add,
    reveal: (id: string) =>
      updatePanelTabs(scope, (state) =>
        state.tabs.some((tab) => tab.id === id) ? { ...state, active: id, open: true } : state,
      ),
    select: (id: string) =>
      updatePanelTabs(scope, (state) =>
        state.tabs.some((tab) => tab.id === id) ? { ...state, active: id } : state,
      ),
    rename: (id: string, title: string) =>
      updatePanelTabs(scope, (state) =>
        state.tabs.some((tab) => tab.id === id && tab.title !== title)
          ? { ...state, tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, title } : tab)) }
          : state,
      ),
    close: (id: string) => closeTabs([id]),
    closeTabs,
  };
};

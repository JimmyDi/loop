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
    close: (id: string) =>
      updatePanelTabs(scope, (state) => {
        const index = state.tabs.findIndex((tab) => tab.id === id);
        if (index < 0) return state;
        disposePanelTab(state.tabs[index]!);
        const tabs = state.tabs.filter((tab) => tab.id !== id);
        return {
          ...state,
          tabs,
          active: state.active === id ? tabs[Math.max(0, index - 1)]?.id : state.active,
        };
      }),
  };
};

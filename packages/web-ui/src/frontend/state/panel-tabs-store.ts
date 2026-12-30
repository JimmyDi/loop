import { create } from "zustand";

import { forgetBrowserTab } from "../lib/browser-history";
import { browserTab } from "../lib/desktop-browser";
import { disposeDesktopTerminal } from "../lib/desktop-terminal";
import type { WorkspaceTabContent } from "../lib/workspace-tab-content";

export type PanelTab = { id: string; title: string; content: WorkspaceTabContent };
export type PanelState = { open: boolean; full?: boolean; active?: string; tabs: PanelTab[] };

export const emptyPanel: PanelState = { open: false, tabs: [] };

export const usePanelTabsStore = create<{ panels: Partial<Record<string, PanelState>> }>(() => ({
  panels: {},
}));

export const updatePanelTabs = (scope: string, change: (panel: PanelState) => PanelState) => {
  usePanelTabsStore.setState(({ panels }) => {
    const current = panels[scope] ?? emptyPanel;
    const next = change(current);
    if (next === current) return { panels };
    if (next.tabs.length) return { panels: { ...panels, [scope]: next } };
    const remaining = { ...panels };
    delete remaining[scope];
    return { panels: remaining };
  });
};

export const disposePanelTab = (tab: PanelTab) => {
  if (tab.content.kind === "terminal") disposeDesktopTerminal(tab.id);
  if (tab.content.kind === "browser") {
    forgetBrowserTab(tab.id);
    void browserTab(tab.id, { action: "close" }).catch(() => {});
  }
};

export const removeSessionPanels = (scopes: string[]) => {
  usePanelTabsStore.setState(({ panels }) => {
    const remaining = { ...panels };
    for (const scope of scopes) {
      remaining[scope]?.tabs.forEach(disposePanelTab);
      delete remaining[scope];
    }
    return { panels: remaining };
  });
};

export const showLinkedTab = (sessionId: string, tab: PanelTab) => {
  const { id } = tab;
  updatePanelTabs(sessionId, (state) => ({
    open: true,
    active: id,
    tabs: state.tabs.some((item) => item.id === id)
      ? state.tabs.map((item) => (item.id === id ? tab : item))
      : [...state.tabs, tab],
  }));
};

import { useEffect } from "react";

import { listenForBrowserOpen, listenForBrowserTabs } from "../lib/desktop-browser";
import { usePanelTabsStore } from "../state/panel-tabs-store";
import type { usePanelTabs } from "./usePanelTabs";

export const useDesktopBrowserTabs = (
  sessionId: string | undefined,
  panel: ReturnType<typeof usePanelTabs>,
) => {
  const addTab = panel.add;
  useEffect(() => {
    if (!sessionId) return;
    return listenForBrowserOpen(sessionId, (tabId, url, newTab) => {
      const state = usePanelTabsStore.getState().panels[sessionId];
      const browsers = state?.tabs.filter((tab) => tab.content.kind === "browser");
      const current = newTab
        ? undefined
        : (browsers?.find((tab) => tab.id === state?.active) ?? browsers?.[0]);
      addTab(
        current ?? { id: tabId, title: url.host, content: { kind: "browser", url: url.href } },
      );
      return current?.id ?? tabId;
    });
  }, [sessionId, addTab]);
  useEffect(() => {
    if (!sessionId) return;
    return listenForBrowserTabs(sessionId, (action, tabId, url) => {
      const tabs = panel.tabs.flatMap(({ id, title, content }) =>
        content.kind === "browser"
          ? [{ id, title, url: content.url, active: panel.open && panel.active === id }]
          : [],
      );
      if (action === "list") return { tabs };
      const tab = tabs.find((entry) => entry.id === tabId && entry.url === url);
      if (!tab) return;
      if (action === "close") panel.close(tab.id);
      else panel.reveal(tab.id);
      return { performed: action, id: tab.id };
    });
  }, [sessionId, panel]);
};

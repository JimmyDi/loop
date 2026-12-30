import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { hasDesktopBrowser } from "../lib/desktop-browser";
import { isRemoteClient } from "../lib/remote-session";
import type { usePanelTabs } from "./usePanelTabs";

const launcherTabId = "workspace:launcher";

export const useChatPanelLauncher = (
  panel: ReturnType<typeof usePanelTabs>,
  workspaceId: string | null | undefined,
) => {
  const { t } = useTranslation();
  const available = !!workspaceId && !isRemoteClient();
  const desktop = hasDesktopBrowser() && !isRemoteClient();
  const openLauncher = () =>
    panel.add({
      id: desktop ? crypto.randomUUID() : launcherTabId,
      title: t("newPanelTab"),
      content: { kind: "launcher" },
    });
  const toggle = () => {
    if (available && !panel.open && !panel.tabs.length) openLauncher();
    else panel.toggle();
  };
  const showToggle =
    available ||
    panel.open ||
    panel.tabs.some(
      ({ content }) => content.kind !== "session-artifacts" && content.kind !== "artifact",
    );
  useEffect(() => {
    if (!desktop || !showToggle) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.repeat ||
        !(event.metaKey || event.ctrlKey) ||
        document.querySelector("dialog[open]")
      )
        return;
      const key = event.key.toLowerCase();
      if (available && key === "t" && !event.shiftKey) openLauncher();
      else if (key === "b" && event.shiftKey) {
        if (panel.open && panel.full) panel.toggleFull();
        else toggle();
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [desktop, showToggle, available, panel, openLauncher, toggle]);
  return {
    showToggle,
    toggle,
    view: desktop ? { full: !!panel.full, toggle: panel.toggleFull } : undefined,
    openLauncher: available ? openLauncher : undefined,
  };
};

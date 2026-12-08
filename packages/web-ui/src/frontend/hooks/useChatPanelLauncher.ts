import { useTranslation } from "react-i18next";

import { isRemoteClient } from "../lib/remote-session";
import type { usePanelTabs } from "./usePanelTabs";

const launcherTabId = "workspace:launcher";

export const useChatPanelLauncher = (
  panel: ReturnType<typeof usePanelTabs>,
  workspaceId: string | null | undefined,
) => {
  const { t } = useTranslation();
  const available = !!workspaceId && !isRemoteClient();
  const openLauncher = () =>
    panel.add({
      id: launcherTabId,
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
  return { showToggle, toggle, openLauncher: available ? openLauncher : undefined };
};

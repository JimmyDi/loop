import { hasDesktopBrowser } from "../../lib/desktop-browser";
import { environment } from "../../lib/environment";
import { isRemoteClient } from "../../lib/remote-session";

export const settingsGroups = [
  {
    label: "personal",
    items: [
      "general",
      "models",
      "appearance",
      "voice",
      ...(isRemoteClient() ? [] : (["knowledge", "diagnostics"] as const)),
      ...(hasDesktopBrowser() ? (["browser"] as const) : []),
      ...(environment === "local-dev" ? (["debug"] as const) : []),
    ],
  },
  { label: "integrations", items: ["mcps", "skills"] },
  { label: "connectivity", items: ["remoteAccess"] },
  { label: "archived", items: ["archivedChats"] },
] as const;

export type SettingsSection = (typeof settingsGroups)[number]["items"][number];

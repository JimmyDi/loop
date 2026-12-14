import { lazy } from "react";

export const ChatWorkspacePanel = lazy(() =>
  import("../components/chat/ChatWorkspacePanel").then((module) => ({
    default: module.ChatWorkspacePanel,
  })),
);

export const ChatBrowserControls = lazy(() =>
  import("../components/chat/ChatBrowserControls").then((module) => ({
    default: module.ChatBrowserControls,
  })),
);

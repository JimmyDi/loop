import { lazy } from "react";
import type { ComponentType } from "react";
import type { ComponentProps } from "react";

import type { WorkspaceTabContent } from "./desktop-browser";

export const WorkspacePanel = lazy(() =>
  import("../components/chat/WorkspacePanel").then((module) => ({
    default: module.WorkspacePanel as ComponentType<
      ComponentProps<typeof module.WorkspacePanel<WorkspaceTabContent>>
    >,
  })),
);

export const PanelResizer = lazy(() =>
  import("../components/chat/PanelResizer").then((module) => ({ default: module.PanelResizer })),
);

export const PanelTabs = lazy(() =>
  import("../components/chat/PanelTabs").then((module) => ({ default: module.PanelTabs })),
);

export const BrowserContentPanel = lazy(() =>
  import("../components/chat/BrowserContentPanel").then((module) => ({
    default: module.BrowserContentPanel,
  })),
);

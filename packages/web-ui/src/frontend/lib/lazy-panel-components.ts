import { lazy, memo } from "react";
import type { ComponentType } from "react";
import type { ComponentProps } from "react";

import type { WorkspaceTabContent } from "./workspace-tab-content";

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
  import("../components/chat/PanelTabs").then((module) => ({
    default: module.PanelTabs as ComponentType<
      ComponentProps<typeof module.PanelTabs<WorkspaceTabContent>>
    >,
  })),
);

export const BrowserContentPanel = lazy(() =>
  import("../components/chat/BrowserContentPanel").then((module) => ({
    default: module.BrowserContentPanel,
  })),
);

export const ProjectChangesPanel = lazy(() =>
  import("../components/chat/ProjectChangesPanel").then((module) => ({
    default: module.ProjectChangesPanel,
  })),
);

export const MapContentPanel = lazy(() =>
  import("../components/openui/MapContentPanel").then((module) => ({
    default: module.MapContentPanel,
  })),
);

export const ProjectTerminalPanel = lazy(() =>
  import("../components/chat/ProjectTerminalPanel").then((module) => ({
    default: module.ProjectTerminalPanel,
  })),
);

export const SandboxDesktopPanel = lazy(() =>
  import("../components/chat/SandboxDesktopPanel").then((module) => ({
    default: memo(module.SandboxDesktopPanel),
  })),
);

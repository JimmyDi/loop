import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import type { usePanelTabs } from "../../hooks/usePanelTabs";
import { PanelResizer } from "../chat/PanelResizer";
import { WorkspacePanel } from "../chat/WorkspacePanel";
import { ArtifactPreview } from "./ArtifactPreview";
import { ArtifactsHeader } from "./ArtifactsHeader";
import "../chat/WorkspacePanelLayout.css";
import "./ArtifactsWorkspace.css";

export const ArtifactsWorkspace = ({
  children,
  panel,
  selecting,
}: {
  children: ReactNode;
  panel: ReturnType<typeof usePanelTabs>;
  selecting: boolean;
}) => {
  const [ratio, setRatio] = useState(0.5);
  const [resizing, setResizing] = useState(false);
  const open = panel.open && panel.tabs.length > 0;
  return (
    <main
      className="artifacts-page chat-panel-workspace"
      data-panel={open}
      data-selecting={selecting}
      data-resizing={resizing}
      style={{ "--panel-ratio": ratio * 100 + "%" } as CSSProperties}
    >
      <ArtifactsHeader panel={panel} />
      <div className="chat-plan-layout" data-panel={open} data-resizing={resizing}>
        {open && <PanelResizer ratio={ratio} change={setRatio} dragging={setResizing} />}
        {children}
        <div className="workspace-panel-slot" inert={!open} aria-hidden={!open}>
          {!!panel.tabs.length && (
            <WorkspacePanel
              tabs={panel.tabs}
              active={panel.active}
              renderContent={(content, tabId) =>
                content.kind === "artifact" ? (
                  <ArtifactPreview preview={content.ref} visible={open && panel.active === tabId} />
                ) : null
              }
            />
          )}
        </div>
      </div>
    </main>
  );
};

import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { usePanelTabs } from "../../hooks/usePanelTabs";
import { useWorkspace } from "../../state/workspace-store";
import { PanelResizer } from "../chat/PanelResizer";
import { WorkspacePanel } from "../chat/WorkspacePanel";
import { LibraryHeader } from "../layout/LibraryHeader";
import { ArtifactPreview } from "./ArtifactPreview";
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
  const { t } = useTranslation();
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
      <LibraryHeader
        title={t("artifacts.title")}
        onBack={() => useWorkspace.getState().hideArtifacts()}
        panel={panel}
      />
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

import { Suspense } from "react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { artifactHref } from "../../../shared/artifacts";
import type { SessionArtifactEntry } from "../../../shared/artifacts";
import { useArtifactActions } from "../../hooks/useArtifactActions";
import { useArtifactColumnWidths } from "../../hooks/useArtifactColumnWidths";
import { usePanelArtifactSelection } from "../../hooks/usePanelArtifactSelection";
import type { usePanelTabs } from "../../hooks/usePanelTabs";
import { artifactAddIcon, artifactDeleteIcon } from "../../lib/artifact-icon";
import {
  MapContentPanel,
  ProjectChangesPanel,
  ProjectTerminalPanel,
  SandboxDesktopPanel,
  WorkspacePanel,
} from "../../lib/lazy-panel-components";
import { PlanContentPanel } from "../../lib/lazy-plan-content";
import { ArtifactColumns } from "../artifacts/ArtifactColumns";
import { ArtifactDeleteDialog } from "../artifacts/ArtifactDeleteDialog";
import { ArtifactDownloadButton } from "../artifacts/ArtifactDownloadButton";
import { ArtifactPreview } from "../artifacts/ArtifactPreview";
import { ArtifactRow } from "../artifacts/ArtifactRow";
import { ErrorNotice } from "../ui/ErrorNotice";
import { IconActionButton } from "../ui/IconActionButton";
import { BrowserContentPanel } from "./BrowserContentPanel";
import { PanelLauncher } from "./PanelLauncher";
import { LinkedFilePanel } from "./LinkedFilePanel";
import { ProjectFilesPanel } from "./ProjectFilesPanel";
import "./ChatWorkspacePanel.css";

export const ChatWorkspacePanel = ({
  panel,
  open,
  sessionId,
  plans,
  running,
  artifacts,
}: {
  panel: ReturnType<typeof usePanelTabs>;
  open: boolean;
  running?: boolean;
  sessionId?: string;
  plans?: readonly ComponentProps<typeof PlanContentPanel>["plan"][];
  artifacts?: SessionArtifactEntry[];
}) => {
  const { t } = useTranslation();
  const action = useArtifactActions(panel);
  const columns = useArtifactColumnWidths("panel");
  const targets = action.deletion.targets;
  const { selection, selected, atLimit, select } = usePanelArtifactSelection(sessionId, artifacts);
  const busy = action.pending || action.deletion.pending;
  const toolbarDisabled = !selected.length || busy;
  return (
    <div className="workspace-panel-slot" inert={!open} aria-hidden={!open}>
      {!!panel.tabs.length && (
        <Suspense fallback={null}>
          <WorkspacePanel
            tabs={panel.tabs}
            active={panel.active}
            renderContent={(content, tabId) => {
              const visible = open && panel.active === tabId;
              switch (content.kind) {
                case "launcher":
                  if (!sessionId) return null;
                  return (
                    <PanelLauncher
                      key={sessionId}
                      sessionId={sessionId}
                      visible={visible}
                      onOpen={(tab) => {
                        panel.add(tab);
                        panel.close(tabId);
                      }}
                    />
                  );
                case "linked-file":
                case "terminal":
                case "project-changes":
                case "project-files":
                case "sandbox-desktop": {
                  if (!sessionId) return null;
                  const props = { sessionId, visible };
                  if (content.kind === "linked-file")
                    return <LinkedFilePanel {...props} content={content} />;
                  if (content.kind === "terminal")
                    return <ProjectTerminalPanel id={tabId} {...props} />;
                  if (content.kind === "project-changes")
                    return <ProjectChangesPanel running={running ?? false} {...props} />;
                  if (content.kind === "sandbox-desktop") return <SandboxDesktopPanel {...props} />;
                  return <ProjectFilesPanel key={sessionId} {...props} />;
                }
                case "browser":
                  return (
                    <BrowserContentPanel
                      id={tabId}
                      session={sessionId}
                      url={content.url}
                      visible={visible}
                      onTitleChange={(title, url) => panel.rename(tabId, title, url)}
                    />
                  );
                case "map":
                  return <MapContentPanel map={content.map} />;
                case "plan": {
                  const plan = plans?.find((item) => item.id === content.planId);
                  return plan ? <PlanContentPanel plan={plan} /> : null;
                }
                case "artifact":
                  return <ArtifactPreview preview={content.ref} visible={visible} />;
                case "session-artifacts":
                  return (
                    <section
                      className="session-artifacts-table"
                      aria-label={t("artifacts.title")}
                      data-selecting={selected.length > 0}
                      style={columns.style}
                    >
                      <ErrorNotice error={action.error} />
                      <div
                        className="session-artifacts-toolbar"
                        role="group"
                        aria-label={t("artifacts.batchActions")}
                      >
                        {selected.length > 0 && (
                          <span>
                            {t(atLimit ? "artifacts.selectionLimit" : "artifacts.selected", {
                              count: selected.length,
                            })}
                          </span>
                        )}
                        <ArtifactDownloadButton
                          key={sessionId}
                          files={selected}
                          disabled={toolbarDisabled}
                        />
                        <IconActionButton
                          label={t("delete")}
                          icon={artifactDeleteIcon}
                          disabled={toolbarDisabled}
                          tooltipPlacement="bottom"
                          onClick={() => action.deletion.prompt(selected)}
                        />
                        <IconActionButton
                          label={t("artifacts.addToChat")}
                          icon={artifactAddIcon}
                          disabled={toolbarDisabled}
                          tooltipPlacement="bottom"
                          onClick={() => action.newTask(selected)}
                        />
                      </div>
                      <ArtifactColumns sizing={columns} />
                      {artifacts?.map(({ sessionId, artifactId, name, size, createdAt }) => (
                        <ArtifactRow
                          key={artifactId}
                          sessionId={sessionId}
                          item={{ id: artifactId, name, size, createdAt }}
                          controls={{
                            pending: busy,
                            selection: {
                              checked: selection.ids.includes(artifactId),
                              disabled: busy || (atLimit && !selection.ids.includes(artifactId)),
                              onSelect: select,
                            },
                            onReveal: action.reveal,
                            onAdd: (ref) => action.newTask([ref]),
                            onDelete: (ref) => action.deletion.prompt([ref]),
                          }}
                          onPreview={(ref) =>
                            panel.add({
                              id: artifactHref(ref),
                              title: ref.name,
                              content: { kind: "artifact", ref },
                            })
                          }
                        />
                      ))}
                    </section>
                  );
              }
            }}
          />
        </Suspense>
      )}
      {!!targets.length && targets[0]?.sessionId === sessionId && (
        <ArtifactDeleteDialog
          names={targets.map((target) => target.name)}
          pending={action.deletion.pending}
          error={action.deletion.error}
          onClose={action.deletion.cancel}
          onConfirm={action.deletion.confirm}
        />
      )}
    </div>
  );
};

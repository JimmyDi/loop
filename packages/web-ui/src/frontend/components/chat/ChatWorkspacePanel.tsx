import { Suspense, useState } from "react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { artifactHref, MAX_ARTIFACT_REFS } from "../../../shared/artifacts";
import type { ArtifactRef, SessionArtifactEntry } from "../../../shared/artifacts";
import { useArtifactActions } from "../../hooks/useArtifactActions";
import { useArtifactColumnWidths } from "../../hooks/useArtifactColumnWidths";
import type { usePanelTabs } from "../../hooks/usePanelTabs";
import { artifactAddIcon, artifactDeleteIcon } from "../../lib/artifact-icon";
import {
  BrowserContentPanel,
  MapContentPanel,
  ProjectChangesPanel,
  ProjectTerminalPanel,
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
import { PanelLauncher } from "./PanelLauncher";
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
  const [selection, setSelection] = useState<{ sessionId?: string; ids: string[] }>({
    sessionId,
    ids: [],
  });
  if (selection.sessionId !== sessionId) setSelection({ sessionId, ids: [] });
  const selected = (artifacts ?? []).flatMap(({ sessionId, artifactId, name }) =>
    selection.ids.includes(artifactId) ? [{ sessionId, artifactId, name }] : [],
  );
  const atLimit = selected.length >= MAX_ARTIFACT_REFS;
  const busy = action.pending || action.deletion.pending;
  const toolbarDisabled = !selected.length || busy;
  const select = ({ artifactId }: ArtifactRef) => {
    const ids = selected.map((item) => item.artifactId);
    if (ids.includes(artifactId))
      setSelection({ sessionId, ids: ids.filter((id) => id !== artifactId) });
    else if (!atLimit) setSelection({ sessionId, ids: [...ids, artifactId] });
  };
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
                  return (
                    <PanelLauncher
                      onOpen={(tab) => {
                        panel.add(tab);
                        panel.close(tabId);
                      }}
                    />
                  );
                case "terminal":
                case "project-changes":
                case "project-files": {
                  if (!sessionId) return null;
                  const props = { sessionId, visible };
                  if (content.kind === "terminal")
                    return <ProjectTerminalPanel id={tabId} {...props} />;
                  if (content.kind === "project-changes")
                    return <ProjectChangesPanel running={running ?? false} {...props} />;
                  return <ProjectFilesPanel key={sessionId} {...props} />;
                }
                case "browser":
                  return (
                    <BrowserContentPanel
                      id={tabId}
                      session={sessionId}
                      url={content.url}
                      visible={visible}
                      onTitleChange={(title) => panel.rename(tabId, title)}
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

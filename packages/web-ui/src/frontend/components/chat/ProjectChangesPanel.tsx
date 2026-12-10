import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { artifactType } from "../../../shared/artifacts";
import { totalProjectChanges } from "../../lib/project-change-tree";
import type { ProjectChange, ProjectChangeScope } from "../../../shared/project-changes";
import { useProjectSplit } from "../../hooks/useProjectSplit";
import { useProjectChanges } from "../../hooks/useProjectChanges";
import { ErrorNotice } from "../ui/ErrorNotice";
import { IconActionButton } from "../ui/IconActionButton";
import { FileTypeIcon } from "../ui/FileTypeIcon";
import { ProjectChangesScope } from "./ProjectChangesScope";
import { ProjectChangesTree } from "./ProjectChangesTree";
import { ProjectChangeDiff } from "./ProjectChangeDiff";
import "../../i18n/project-changes";
import "./ProjectChangesPanel.css";

const changeCounts = ({ additions, deletions }: Pick<ProjectChange, "additions" | "deletions">) =>
  additions === null && deletions === null ? null : (
    <span className="project-change-counts">
      {additions !== null && <span className="project-change-additions">+{additions}</span>}
      {deletions !== null && <span className="project-change-deletions">−{deletions}</span>}
    </span>
  );

export const ProjectChangesPanel = ({
  sessionId,
  visible,
  running,
}: {
  sessionId: string;
  visible: boolean;
  running: boolean;
}) => {
  const { t } = useTranslation();
  const listId = useId();
  const split = useProjectSplit(t("projectChanges.resizeFiles"), listId, undefined, 0.48);
  const [scope, setScope] = useState<ProjectChangeScope>("uncommitted");
  const [selection, setSelection] = useState<string>();
  const [filter, setFilter] = useState("");
  const { list, changes, entries, diffs, refresh } = useProjectChanges(
    sessionId,
    visible,
    running,
    scope,
    selection,
  );
  const term = filter.trim().toLowerCase();
  const matches = changes.filter(
    (change) =>
      change.path.toLowerCase().includes(term) || change.previousPath?.toLowerCase().includes(term),
  );
  const kind = list.data?.kind;
  const message = kind && kind !== "ready" ? kind : changes.length ? "selectFile" : "empty";
  return (
    <div className="project-changes">
      <header className="project-changes-header">
        <ProjectChangesScope
          sessionId={sessionId}
          scope={scope}
          select={(value) => {
            setScope(value);
            setSelection(undefined);
          }}
        >
          {changeCounts(totalProjectChanges(changes))}
        </ProjectChangesScope>
        <IconActionButton
          label={t("projectChanges.refresh")}
          icon="M20 10a8 8 0 1 0-1 7m1-13v6h-6"
          onClick={refresh}
          tooltipPlacement="bottom"
        />
      </header>
      <div className="project-changes-body" style={split.style}>
        <section className="project-changes-preview" aria-label={t("projectChanges.preview")}>
          {list.error ? (
            <ErrorNotice error={list.error} />
          ) : list.isPending ? (
            <p role="status">{t("loading")}</p>
          ) : entries.length ? (
            <>
              <div className="project-changes-file-header">
                <FileTypeIcon type={artifactType(selection ?? "")} />
                <h3 title={selection}>{selection}</h3>
                {changeCounts(totalProjectChanges(entries))}
              </div>
              {entries.map(({ layer }, index) => {
                const diff = diffs[index];
                return (
                  <section key={layer} aria-label={t("projectChanges." + layer)}>
                    {entries.length > 1 && <h4>{t("projectChanges." + layer)}</h4>}
                    {diff.error ? (
                      <ErrorNotice error={diff.error} />
                    ) : !diff.data ? (
                      <p role="status">{t("loading")}</p>
                    ) : diff.data.kind === "text" && diff.data.text ? (
                      <ProjectChangeDiff
                        path={selection ?? ""}
                        text={diff.data.text}
                        untracked={layer === "untracked"}
                      />
                    ) : (
                      <p role="status">
                        {t(
                          "projectChanges." +
                            (diff.data.kind === "text" ? "noDiff" : diff.data.kind),
                        )}
                      </p>
                    )}
                  </section>
                );
              })}
            </>
          ) : (
            <div className="project-changes-empty" role="status">
              {message === "empty" && (
                <svg
                  width="66"
                  height="76"
                  viewBox="0 0 66 76"
                  fill="none"
                  stroke="currentColor"
                  aria-hidden="true"
                >
                  <path
                    transform="rotate(14 33 38)"
                    d="M15 4h30l13 13v49a5 5 0 0 1-5 5H15a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Zm30 0v14h13M25 32h16m-8-8v16m-8 11h16"
                  />
                </svg>
              )}
              <h3>{t("projectChanges." + message)}</h3>
              {message === "empty" && <p>{t("projectChanges.emptyDescription")}</p>}
            </div>
          )}
        </section>
        <div className="project-changes-resizer" {...split.separator} />
        <nav id={listId} className="project-changes-files" aria-label={t("projectChanges.files")}>
          <div className="project-changes-filter">
            <input
              type="search"
              aria-label={t("projectFiles.filter")}
              placeholder={t("projectFiles.filterPlaceholder")}
              value={filter}
              onChange={(event) => setFilter(event.currentTarget.value)}
            />
          </div>
          <ProjectChangesTree
            changes={matches}
            filtering={!!term}
            selected={selection}
            select={setSelection}
            counts={changeCounts}
          />
          {!matches.length && list.data?.kind === "ready" && <p>{t("projectFiles.noMatches")}</p>}
        </nav>
      </div>
    </div>
  );
};

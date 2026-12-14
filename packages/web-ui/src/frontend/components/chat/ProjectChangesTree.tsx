import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { artifactType } from "../../../shared/artifacts";
import type { ProjectChange } from "../../../shared/project-changes";
import { buildProjectChangeTree, totalProjectChanges } from "../../lib/project-change-tree";
import { toggleTreePath } from "../../lib/project-tree";
import { ActionButton } from "../ui/ActionButton";
import { FileTypeIcon } from "../ui/FileTypeIcon";
import "../../i18n/project-changes";
import "./ProjectChangesTree.css";

type Props = {
  changes: readonly ProjectChange[];
  filtering: boolean;
  selected?: string;
  select(path: string): void;
  counts(totals: Pick<ProjectChange, "additions" | "deletions">): ReactNode;
};

export const ProjectChangesTree = ({ changes, filtering, selected, select, counts }: Props) => {
  const { t } = useTranslation();
  const [closed, setClosed] = useState(new Set<string>());
  const [filteredClosed, setFilteredClosed] = useState(new Set<string>());
  const model = useMemo(() => buildProjectChangeTree(changes), [changes]);
  const collapsed = filtering ? filteredClosed : closed;
  if (!changes.length) return null;
  const rootOpen = !collapsed.has("");
  const rows = rootOpen ? model.rows(collapsed) : [];
  const toggle = (path: string) =>
    (filtering ? setFilteredClosed : setClosed)((current) => toggleTreePath(current, path));
  return (
    <>
      <ActionButton
        className="ghost project-change-folder project-change-root"
        aria-expanded={rootOpen}
        onClick={() => toggle("")}
      >
        <span className="project-change-chevron" aria-hidden="true" />
        <span className="project-change-path">{t("projectChanges.files")}</span>
        <span className="project-change-dot" aria-hidden="true" />
      </ActionButton>
      {rootOpen && (
        <ul className="project-change-tree">
          {rows.map(({ path, name, kind, depth, expanded }) => {
            const inset = Math.min(depth, 12) * 10;
            if (kind === "directory")
              return (
                <li key={"directory:" + path}>
                  <ActionButton
                    className="ghost project-change-folder"
                    style={{ paddingInlineStart: inset + 6 }}
                    aria-expanded={expanded}
                    title={path}
                    onClick={() => toggle(path)}
                  >
                    <span className="project-change-chevron" aria-hidden="true" />
                    <span className="project-change-path">{name}</span>
                    <span className="project-change-dot" aria-hidden="true" />
                  </ActionButton>
                </li>
              );
            const entries = model.files.get(path);
            if (!entries?.length) return null;
            const { status, previousPath } = entries[0];
            const added = entries.every((entry) => entry.status === "?" || entry.status === "A");
            const deleted = entries.every((entry) => entry.status === "D");
            const showDot = !added && !deleted && (status === "M" || entries.length > 1);
            const label = entries
              .map(
                (entry) =>
                  t("projectChanges." + entry.layer) +
                  " · " +
                  t("projectChanges.status." + entry.status, { defaultValue: entry.status }),
              )
              .join(", ");
            const stats = totalProjectChanges(entries);
            return (
              <li key={"file:" + path}>
                <ActionButton
                  className="ghost project-change-file"
                  style={{ paddingInlineStart: inset + 16 }}
                  aria-current={selected === path ? "true" : undefined}
                  title={(previousPath ? previousPath + " → " : "") + path + " · " + label}
                  onClick={() => select(path)}
                >
                  <FileTypeIcon type={artifactType(path)} />
                  <span className="project-change-path">{name}</span>
                  {counts({ ...stats, deletions: stats.deletions || null })}
                  <span
                    className="project-change-status"
                    data-added={added}
                    data-deleted={deleted}
                    data-dot={showDot}
                    aria-label={label}
                  >
                    {added ? "+" : showDot ? null : status}
                  </span>
                </ActionButton>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
};

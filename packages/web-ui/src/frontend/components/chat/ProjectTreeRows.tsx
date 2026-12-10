import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { artifactType } from "../../../shared/artifacts";
import { useProjectTreeFocus } from "../../hooks/useProjectTreeFocus";
import type { useVirtualTree } from "../../hooks/useVirtualTree";
import { type ProjectTreeRow, parentPath } from "../../lib/project-tree";
import { FileTypeIcon } from "../ui/FileTypeIcon";
import "../../i18n/project-files";
import "./ProjectTreeRows.css";

type Props = {
  rows: readonly ProjectTreeRow[];
  window: ReturnType<typeof useVirtualTree>;
  mode: "browse" | "search";
  selected?: string;
  reveal?: string;
  onRevealed(): void;
  activate(row: ProjectTreeRow, toggleOnly: boolean): void;
  status(row: ProjectTreeRow): "pending" | "error" | "empty" | undefined;
};

const highlightedName = (row: ProjectTreeRow) => {
  if (!row.matched?.length) return row.name;
  const parts = row.matched.flatMap(([start, end], index) => [
    row.name.slice(row.matched?.[index - 1]?.[1] ?? 0, start),
    <mark key={start}>{row.name.slice(start, end)}</mark>,
  ]);
  return [...parts, row.name.slice(row.matched.at(-1)?.[1])];
};

export const ProjectTreeRows = ({
  rows,
  window,
  mode,
  selected,
  reveal,
  onRevealed,
  activate,
  status,
}: Props) => {
  const { t } = useTranslation();
  const { elements, indexes, tabStop, focusRow, setFocus, anchorRow } = useProjectTreeFocus(
    rows,
    window,
    mode,
    reveal,
    onRevealed,
  );

  const act = (row: ProjectTreeRow, index: number, toggleOnly = false) => {
    if (row.kind === "directory") anchorRow(row.path, index);
    if (row.kind === "more") {
      const previous = rows[index - 1];
      if (previous) focusRow(index - 1);
    }
    activate(row, toggleOnly);
  };
  const keydown = (event: KeyboardEvent<HTMLDivElement>, row: ProjectTreeRow, index: number) => {
    const key = event.key;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step =
      key === "ArrowDown"
        ? index + 1
        : key === "ArrowUp"
          ? index - 1
          : key === "Home"
            ? 0
            : rows.length - 1;
    switch (key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End":
        focusRow(Math.max(0, Math.min(rows.length - 1, step)));
        break;
      case "ArrowRight":
        if (row.kind === "directory") {
          if (!row.expanded) act(row, index);
          else if (rows[index + 1]?.depth === row.depth + 1) focusRow(index + 1);
        }
        break;
      case "ArrowLeft": {
        if (row.expanded) act(row, index, true);
        else {
          const parent = parentPath(row.kind === "more" ? row.name + "/more" : row.path);
          if (parent) focusRow(rows.findIndex((item) => item.path === parent));
        }
        break;
      }
      case "Enter":
      case " ":
        act(row, index);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      className="project-tree-rows"
      role="tree"
      aria-label={t("projectFiles.tree")}
      style={{ height: rows.length * window.rowHeight }}
    >
      {indexes.map((index) => {
        const row = rows[index];
        const state = status(row);
        const name =
          row.kind === "more" ? t(state === "error" ? "retry" : "projectFiles.loadMore") : row.name;
        return (
          <div
            key={row.path}
            ref={(node) => {
              if (node) elements.current.set(row.path, node);
              else elements.current.delete(row.path);
            }}
            role="treeitem"
            className="project-files-row"
            title={name}
            aria-label={name}
            aria-description={
              row.count === undefined
                ? undefined
                : t("projectFiles.matchCount", { count: row.count })
            }
            aria-level={row.depth}
            aria-posinset={row.position}
            aria-setsize={row.size}
            aria-current={row.path === selected ? "true" : undefined}
            aria-expanded={row.kind === "directory" ? row.expanded : undefined}
            aria-busy={state === "pending" || undefined}
            tabIndex={index === tabStop ? 0 : -1}
            style={{
              top: index * window.rowHeight,
              height: window.rowHeight,
              paddingInlineStart: 6 + 12 * Math.min(row.depth - 1, 14),
            }}
            onFocus={() => setFocus(row.path)}
            onKeyDown={(event) => keydown(event, row, index)}
            onClick={() => {
              focusRow(index);
              act(row, index);
            }}
          >
            {row.kind === "directory" && (
              <span className="project-tree-chevron" aria-hidden="true">
                {row.expanded ? "▾" : "▸"}
              </span>
            )}
            {row.kind === "file" && <FileTypeIcon type={artifactType(row.name)} />}
            <span className="project-tree-name">
              {row.kind === "more" ? name : highlightedName(row)}
            </span>
            {row.count !== undefined && (
              <span
                className="project-tree-count"
                aria-label={t("projectFiles.matchCount", { count: row.count })}
              >
                {row.count}
              </span>
            )}
            {state === "pending" && (
              <span className="project-tree-spinner" aria-label={t("loading")} />
            )}
            {state === "error" && row.kind === "directory" && (
              <span className="project-tree-count" title={t("retry")}>
                !
              </span>
            )}
            {state === "empty" && (
              <span className="project-tree-count">{t("projectFiles.emptyFolder")}</span>
            )}
          </div>
        );
      })}
    </div>
  );
};

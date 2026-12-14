import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useProjectFileFilter } from "../../hooks/useProjectFileFilter";
import { useProjectQuickOpen } from "../../hooks/useProjectQuickOpen";
import { useProjectTreeReveal } from "../../hooks/useProjectTreeReveal";
import { useProjectTree } from "../../hooks/useProjectTree";
import { useVirtualTree } from "../../hooks/useVirtualTree";
import { buildSearchRows, toggleTreePath } from "../../lib/project-tree";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import { ProjectTreeRows } from "./ProjectTreeRows";
import "../../i18n/project-files";
import "./ProjectFilesTree.css";

export const ProjectFilesTree = ({
  id,
  sessionId,
  open,
  visible,
  onOpen,
  selected,
  select,
  locate,
}: {
  id: string;
  sessionId: string;
  open: boolean;
  visible: boolean;
  onOpen(): void;
  selected?: string;
  select(path: string): void;
  locate?: { path: string };
}) => {
  const { t } = useTranslation();
  const scroll = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [focusPath, setFocusPath] = useState<string>();
  const [missing, setMissing] = useState(false);
  const filter = useProjectFileFilter(sessionId, visible && open);
  const browse = useProjectTree(sessionId, visible && open && !filter.active);
  const root = browse.directories.get("");
  const searchRows = useMemo(
    () => buildSearchRows(filter.data?.paths ?? [], filter.term, collapsed),
    [filter.data, filter.term, collapsed],
  );
  const rows = filter.active ? searchRows : browse.rows;
  const mode = filter.active ? "search" : "browse";
  const ready =
    visible && open && (filter.active ? !filter.pending && !filter.error : !!root?.loaded);
  const virtual = useVirtualTree(scroll, mode, rows.length, ready);
  const clear = () => {
    filter.setValue("");
    input.current?.focus({ preventScroll: true });
  };

  useProjectQuickOpen(input, visible, open, onOpen);
  useProjectTreeReveal({
    locate,
    filter,
    browse,
    focusPath,
    setFocusPath,
    setMissing,
    ready,
    rows,
    reset: () => {
      virtual.resetMode("browse");
      input.current?.focus({ preventScroll: true });
    },
  });

  const total = filter.data?.total ?? 0;
  const shown = filter.data?.paths?.length ?? 0;
  return (
    <nav
      ref={scroll}
      className="project-files-tree"
      id={id}
      aria-label={t("projectFiles.tree")}
      hidden={!open}
      onScroll={virtual.onScroll}
    >
      <div ref={virtual.header} className="project-file-filter-header">
        <div className="project-file-filter">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            ref={input}
            type="search"
            aria-label={t("projectFiles.filter")}
            placeholder={t("projectFiles.filterPlaceholder")}
            value={filter.value}
            maxLength={255}
            spellCheck={false}
            onChange={(event) => {
              filter.setValue(event.currentTarget.value);
              setCollapsed(new Set());
              setMissing(false);
              setFocusPath(undefined);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape" && filter.value) clear();
              else if (event.key === "ArrowDown" && rows[0]) setFocusPath(rows[0].path);
              else if (event.key === "Enter" && filter.active && ready && filter.data?.paths?.[0])
                select(filter.data.paths[0]);
              else return;
              event.preventDefault();
              event.stopPropagation();
            }}
          />
          {!!filter.value && (
            <ActionButton
              className="ghost project-file-filter-clear"
              aria-label={t("projectFiles.clearFilter")}
              onClick={clear}
            >
              ×
            </ActionButton>
          )}
        </div>
        {!filter.active && (
          <ActionButton
            className="ghost project-tree-collapse"
            aria-label={t("projectFiles.collapseAll")}
            title={t("projectFiles.collapseAll")}
            onClick={() => {
              browse.collapse();
              setFocusPath(undefined);
              virtual.move(0);
            }}
          >
            ⊟
          </ActionButton>
        )}
        {filter.active && !filter.pending && !!shown && (
          <div className="project-file-results" role="status">
            {t(shown < total ? "projectFiles.showingMatches" : "projectFiles.matchCount", {
              shown,
              total,
              count: total,
            })}
          </div>
        )}
        {missing && !filter.active && <p role="status">{t("projectFiles.revealMissing")}</p>}
        {filter.active && filter.truncated && shown >= total && (
          <p role="status">{t("projectFiles.filterTruncated")}</p>
        )}
      </div>
      {filter.active && filter.error && (
        <div>
          <ErrorNotice error={filter.error} />
          <ActionButton onClick={() => void filter.retry()}>{t("retry")}</ActionButton>
        </div>
      )}
      {filter.active && !filter.error && (filter.pending || !shown) && (
        <p role="status">{t(filter.pending ? "loading" : "projectFiles.noMatches")}</p>
      )}
      {!filter.active &&
        !root?.loaded &&
        (root?.error ? (
          <div>
            <ErrorNotice error={root.error} />
            <ActionButton onClick={root.retry}>{t("retry")}</ActionButton>
          </div>
        ) : (
          <p role="status">{t("loading")}</p>
        ))}
      {!filter.active && root?.loaded && !rows.length && <p>{t("projectFiles.emptyDirectory")}</p>}
      {ready && !!rows.length && (
        <ProjectTreeRows
          rows={rows}
          window={virtual}
          mode={mode}
          selected={selected}
          reveal={focusPath}
          onRevealed={() => setFocusPath(undefined)}
          status={(row) => (filter.active ? undefined : browse.status(row))}
          activate={(row, toggleOnly) => {
            if (row.kind === "file") select(row.path);
            else if (filter.active) setCollapsed((current) => toggleTreePath(current, row.path));
            else browse.activate(row, toggleOnly);
          }}
        />
      )}
    </nav>
  );
};

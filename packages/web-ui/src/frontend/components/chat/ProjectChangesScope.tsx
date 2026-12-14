import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import type {
  ProjectChangeCommit,
  ProjectChangePulls,
  ProjectChangeScope,
} from "../../../shared/project-changes";
import { useProjectMenu } from "../../hooks/useProjectMenu";
import { api } from "../../lib/api";
import "../../i18n/project-changes";
import "./ProjectChangesScope.css";

const filters = ["uncommitted", "unstaged", "staged", "branch"] as const;
const labelKey = (scope: (typeof filters)[number]) => (scope === "uncommitted" ? "scope" : scope);

export const ProjectChangesScope = ({
  sessionId,
  scope,
  select,
  children,
}: {
  sessionId: string;
  scope: ProjectChangeScope;
  select(scope: ProjectChangeScope): void;
  children: ReactNode;
}) => {
  const { t, i18n } = useTranslation();
  const menu = useProjectMenu(undefined, "left");
  const id = useId();
  const [view, setView] = useState<"commits" | "pulls">();
  const endpoint = "/sessions/" + encodeURIComponent(sessionId) + "/project-changes";
  const commits = useQuery({
    queryKey: ["project-change-sources", sessionId, "commits"],
    queryFn: ({ signal }) => api<ProjectChangeCommit[]>(endpoint + "/commits", { signal }),
    enabled: menu.open && view === "commits",
    retry: false,
  });
  const pulls = useQuery({
    queryKey: ["project-change-sources", sessionId, "pulls"],
    queryFn: ({ signal }) => api<ProjectChangePulls>(endpoint + "/pulls", { signal }),
    enabled: menu.open && view === "pulls",
    retry: false,
  });
  const choose = (value: ProjectChangeScope) => {
    select(value);
    menu.close();
  };
  const filterItem = (value: (typeof filters)[number]) => (
    <button type="button" role="menuitem" onClick={() => choose(value)} key={value}>
      {t("projectChanges." + labelKey(value))}
      {scope === value && <span aria-label={t("projectChanges.selectedScope")}>✓</span>}
    </button>
  );
  const label = typeof scope === "string" ? t("projectChanges." + labelKey(scope)) : scope.title;
  return (
    <div className="project-changes-scope">
      <button
        type="button"
        ref={menu.trigger}
        className="project-changes-scope-trigger"
        title={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? id : undefined}
        onClick={() => {
          if (menu.open) menu.close();
          else {
            setView(undefined);
            menu.setOpen(true);
          }
        }}
      >
        <span>{label}</span>
        <span className="project-changes-scope-chevron" aria-hidden="true" />
      </button>
      {children}
      {menu.open &&
        createPortal(
          <div
            id={id}
            className="project-changes-scope-menu"
            role="menu"
            tabIndex={-1}
            ref={menu.panel}
            style={menu.position}
            onKeyDown={(event) => {
              if (view && event.key === "ArrowLeft") {
                event.preventDefault();
                setView(undefined);
              } else menu.navigate(event);
            }}
          >
            {view ? (
              <>
                <button type="button" role="menuitem" autoFocus onClick={() => setView(undefined)}>
                  ‹ {t("projectChanges." + view)}
                </button>
                <hr />
                {view === "commits" ? (
                  commits.isPending ? (
                    <p role="status">{t("loading")}</p>
                  ) : commits.isError ? (
                    <p role="status">{t("projectChanges.historyError")}</p>
                  ) : !commits.data?.length ? (
                    <p>{t("projectChanges.noCommits")}</p>
                  ) : (
                    commits.data.map((commit) => (
                      <button
                        type="button"
                        role="menuitem"
                        key={commit.id}
                        title={commit.id}
                        onClick={() =>
                          choose({
                            commit: commit.id,
                            title: commit.title || commit.id.slice(0, 8),
                          })
                        }
                      >
                        <span>{commit.title || commit.id.slice(0, 8)}</span>
                        <small>{new Date(commit.date).toLocaleDateString(i18n.language)}</small>
                      </button>
                    ))
                  )
                ) : pulls.isPending ? (
                  <p role="status">{t("loading")}</p>
                ) : pulls.data?.kind === "ready" ? (
                  pulls.data.pulls.length ? (
                    pulls.data.pulls.map((pull) => (
                      <a
                        role="menuitem"
                        key={pull.number}
                        href={pull.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => menu.close(false)}
                        title={pull.title}
                      >
                        <span>
                          #{pull.number} {pull.title}
                          <small>
                            {pull.head} → {pull.base}
                          </small>
                        </span>
                      </a>
                    ))
                  ) : (
                    <p>{t("projectChanges.noPulls")}</p>
                  )
                ) : (
                  <p role="status">{t("projectChanges.pullsUnavailable")}</p>
                )}
              </>
            ) : (
              <>
                {filters.slice(0, 3).map(filterItem)}
                <hr />
                <button type="button" role="menuitem" onClick={() => setView("commits")}>
                  {t("projectChanges.commits")}
                  <span aria-hidden="true">›</span>
                </button>
                {filterItem("branch")}
                <button type="button" role="menuitem" onClick={() => setView("pulls")}>
                  {t("projectChanges.pulls")}
                  <span aria-hidden="true">›</span>
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
};

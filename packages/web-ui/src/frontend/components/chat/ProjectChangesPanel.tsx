import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ProjectChange } from "../../../shared/project-changes";
import { useProjectChanges } from "../../hooks/useProjectChanges";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import "./ProjectChangesPanel.css";

const layers = ["staged", "unstaged", "untracked"] as const;
const changeKey = (change: ProjectChange) => change.layer + ":" + change.path;
const lineKind = (line: string) => {
  if (line.startsWith("@@")) return "context";
  if (line.startsWith("+") && !line.startsWith("+++ ")) return "addition";
  if (line.startsWith("-") && !line.startsWith("--- ")) return "deletion";
};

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
  const [selection, setSelection] = useState<string>();
  const [filter, setFilter] = useState("");
  const { list, entries, diffs, refresh } = useProjectChanges(
    sessionId,
    visible,
    running,
    selection,
  );
  const changes = list.data?.kind === "ready" ? list.data.changes : [];
  const term = filter.trim().toLowerCase();
  const matches = changes.filter(
    (change) =>
      change.path.toLowerCase().includes(term) || change.previousPath?.toLowerCase().includes(term),
  );
  const message =
    list.data?.kind && list.data.kind !== "ready"
      ? list.data.kind
      : changes.length
        ? "selectFile"
        : "empty";
  return (
    <div className="project-changes">
      <header className="project-changes-header">
        <span className="project-changes-scope">{t("projectChanges.scope")}</span>
        <ActionButton
          className="icon ghost"
          onClick={refresh}
          aria-label={t("projectChanges.refresh")}
          title={t("projectChanges.refresh")}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <path d="M20 10a8 8 0 1 0-1 7m1-13v6h-6" />
          </svg>
        </ActionButton>
      </header>
      <div className="project-changes-body">
        <section className="project-changes-preview" aria-label={t("projectChanges.preview")}>
          {list.error ? (
            <ErrorNotice error={list.error} />
          ) : list.isPending ? (
            <p role="status">{t("loading")}</p>
          ) : entries.length ? (
            <>
              <h3 title={selection}>{selection}</h3>
              {entries.map(({ layer }, index) => {
                const diff = diffs[index];
                return (
                  <section key={layer} aria-label={t("projectChanges." + layer)}>
                    <h4>{t("projectChanges." + layer)}</h4>
                    {diff.error ? (
                      <ErrorNotice error={diff.error} />
                    ) : !diff.data ? (
                      <p role="status">{t("loading")}</p>
                    ) : diff.data.kind === "text" && diff.data.text ? (
                      <pre tabIndex={0}>
                        {diff.data.text
                          .trimEnd()
                          .split("\n")
                          .map((line, index) => (
                            <span key={index} data-kind={lineKind(line)}>
                              {line}
                            </span>
                          ))}
                      </pre>
                    ) : (
                      <p role="status">
                        {t(
                          "projectChanges." +
                            (diff.data.kind === "text" ? "noDiff" : diff.data.kind),
                        )}
                      </p>
                    )}{" "}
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
                  <g transform="rotate(14 33 38)">
                    <path d="M15 4h30l13 13v49a5 5 0 0 1-5 5H15a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Zm30 0v14h13" />
                    <path strokeWidth="4" strokeLinecap="round" d="M25 32h16m-8-8v16m-8 11h16" />
                  </g>
                </svg>
              )}
              <h3>{t("projectChanges." + message)}</h3>
              {message === "empty" && <p>{t("projectChanges.emptyDescription")}</p>}
            </div>
          )}
        </section>
        <nav className="project-changes-files" aria-label={t("projectChanges.files")}>
          <input
            type="search"
            aria-label={t("projectFiles.filter")}
            placeholder={t("projectFiles.filterPlaceholder")}
            value={filter}
            onChange={(event) => setFilter(event.currentTarget.value)}
          />
          {!matches.length && list.data?.kind === "ready" && <p>{t("projectFiles.noMatches")}</p>}
          {layers.map((layer) => {
            const entries = matches.filter((change) => change.layer === layer);
            if (!entries.length) return null;
            return (
              <section key={layer} aria-label={t("projectChanges." + layer)}>
                <h3>{t("projectChanges." + layer)}</h3>
                {entries.map((change) => (
                  <ActionButton
                    key={changeKey(change)}
                    className="ghost project-change-file"
                    aria-current={selection === change.path ? "true" : undefined}
                    title={
                      change.previousPath ? change.previousPath + " → " + change.path : change.path
                    }
                    onClick={() => setSelection(change.path)}
                  >
                    <span
                      className="project-change-status"
                      aria-label={t("projectChanges.status." + change.status, {
                        defaultValue: change.status,
                      })}
                    >
                      {change.status}
                    </span>
                    <span className="project-change-path">
                      {change.previousPath ? change.previousPath + " → " : ""}
                      {change.path}
                    </span>
                    {change.additions !== null && (
                      <span className="project-change-additions">+{change.additions}</span>
                    )}
                    {change.deletions !== null && (
                      <span className="project-change-deletions">−{change.deletions}</span>
                    )}
                  </ActionButton>
                ))}
              </section>
            );
          })}
        </nav>
      </div>
    </div>
  );
};

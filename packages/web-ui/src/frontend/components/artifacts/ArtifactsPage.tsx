import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";

import { artifactHref, artifactType } from "../../../shared/artifacts";
import type { ArtifactGroup, ArtifactRef, ArtifactType } from "../../../shared/artifacts";
import type { SessionSnapshot } from "../../../shared/protocol";
import { useArtifactActions } from "../../hooks/useArtifactActions";
import { useArtifactColumnWidths } from "../../hooks/useArtifactColumnWidths";
import { api, command } from "../../lib/api";
import { useWorkspace } from "../../state/workspace-store";
import { usePanelTabs } from "../../hooks/usePanelTabs";
import { ErrorNotice } from "../ui/ErrorNotice";
import { ArtifactRow } from "./ArtifactRow";
import { ArtifactColumns } from "./ArtifactColumns";
import { ArtifactTypeFilter } from "./ArtifactTypeFilter";
import { ArtifactsWorkspace } from "./ArtifactsWorkspace";
import { ArtifactDeleteDialog } from "./ArtifactDeleteDialog";
import "./ArtifactsPage.css";

export const ArtifactsPage = () => {
  const { t } = useTranslation();
  const { data, error } = useQuery({
    queryKey: ["artifacts"],
    queryFn: () => api<ArtifactGroup[]>("/artifacts"),
  });
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<ArtifactType | "">("");
  const [favorites, setFavorites] = useState(false);
  const [selected, setSelected] = useState<ArtifactRef[]>([]);
  const panel = usePanelTabs("artifacts");
  const action = useArtifactActions(
    data,
    panel,
    (ref) => setSelected((items) => items.filter((item) => item.artifactId !== ref.artifactId)),
    favorites,
  );
  const columns = useArtifactColumnWidths();
  const groups = useMemo(() => {
    const search = query.trim().toLowerCase();
    return (data ?? [])
      .map((group) => ({
        ...group,
        artifacts: group.artifacts
          .filter(
            (item) =>
              (!favorites || item.favoritedAt) &&
              (!kind || artifactType(item.name) === kind) &&
              (item.name.toLowerCase().includes(search) ||
                group.title?.toLowerCase().includes(search)),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      }))
      .filter((group) => group.artifacts.length)
      .sort((a, b) => b.artifacts[0]!.createdAt.localeCompare(a.artifacts[0]!.createdAt));
  }, [data, query, kind, favorites]);
  const newTask = (items: ArtifactRef[]) =>
    void action.run(async () => {
      const snapshot = await command<SessionSnapshot>("/sessions", { workspaceId: null });
      const workspace = useWorkspace.getState();
      workspace.attachArtifacts(snapshot.sessionId, items);
      workspace.open({ id: snapshot.sessionId, workspaceId: null });
    });
  return (
    <ArtifactsWorkspace panel={panel} selecting={selected.length > 0}>
      <div className="artifact-library" style={columns.style}>
        <div className="artifacts-filters">
          <ArtifactTypeFilter
            value={kind}
            onChange={(next) => {
              setKind(next);
              setSelected([]);
            }}
          />
          <div className="artifact-search-filter">
            <input
              aria-label={t("artifacts.search")}
              placeholder={t("artifacts.search")}
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSelected([]);
              }}
            />
          </div>
          <button
            type="button"
            className="artifact-favorites-filter"
            role="switch"
            aria-checked={favorites}
            onClick={() => {
              setFavorites((value) => !value);
              setSelected([]);
            }}
          >
            <span className="artifact-favorites-track" aria-hidden="true" />
            {t("artifacts.favorites")}
          </button>
        </div>
        <ErrorNotice error={error ?? action.error} />
        {!data && !error && <p role="status">{t("loading")}</p>}
        {data && !groups.length && <p role="status">{t("artifacts.empty")}</p>}
        {!!groups.length && <ArtifactColumns {...columns} />}
        {groups.map((group) => (
          <section key={group.id} className="artifact-group">
            <button
              type="button"
              className="artifact-session"
              onClick={() =>
                useWorkspace.getState().open({ id: group.id, workspaceId: group.workspaceId })
              }
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M11 5h5a5 5 0 0 1 5 5v10H9a5 5 0 0 1-5-5v-3"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M5 2 6.4 4.6 9 6 6.4 7.4 5 10 3.6 7.4 1 6l2.6-1.4L5 2Z"
                  fill="currentColor"
                />
                <circle cx="10" cy="13" r="1" fill="currentColor" />
                <circle cx="15" cy="13" r="1" fill="currentColor" />
              </svg>
              <span className="artifact-session-title">{group.title || t("newTask")}</span>
            </button>
            {group.artifacts.map((item) => {
              const checked = selected.some((row) => row.artifactId === item.id);
              return (
                <ArtifactRow
                  key={item.id}
                  sessionId={group.id}
                  item={item}
                  checked={checked}
                  pending={action.pending}
                  onSelect={(ref) =>
                    setSelected((rows) =>
                      checked
                        ? rows.filter((row) => row.artifactId !== item.id)
                        : [...rows, ref].slice(0, 32),
                    )
                  }
                  onAdd={(ref) => newTask([ref])}
                  onFavorite={action.favorite}
                  onDelete={action.deletion.prompt}
                  onPreview={(ref) =>
                    panel.add({
                      id: artifactHref(ref),
                      title: ref.name,
                      content: { kind: "artifact", ref },
                    })
                  }
                  onReveal={(ref) =>
                    void action.run(() => command(artifactHref(ref).slice(4) + "/reveal"))
                  }
                />
              );
            })}
          </section>
        ))}
        {selected.length > 1 && (
          <div className="artifact-batch" role="group" aria-labelledby="artifact-selection-count">
            <span id="artifact-selection-count">
              {t("artifacts.selected", { count: selected.length })}
            </span>
            <button type="button" disabled={action.pending} onClick={() => newTask(selected)}>
              {t("artifacts.add")}
            </button>
          </div>
        )}
      </div>
      {action.deletion.target && (
        <ArtifactDeleteDialog
          name={action.deletion.target.name}
          pending={action.deletion.pending}
          error={action.deletion.error}
          onClose={action.deletion.cancel}
          onConfirm={action.deletion.confirm}
        />
      )}
    </ArtifactsWorkspace>
  );
};

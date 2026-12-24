import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { embeddingPollInterval } from "../../../shared/knowledge";
import { useWorkspace } from "../../state/workspace-store";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { command } from "../../lib/api";
import { taskSources, updateSources } from "../../lib/task-sources";
import { knowledgeIcon } from "../../lib/knowledge-icon";
import "../../i18n/library";
import "./TaskSources.css";

export const TaskSources = ({ session, disabled }: { session: string; disabled: boolean }) => {
  const { t } = useTranslation();
  const client = useQueryClient();
  const draft = useWorkspace((state) => state.draftSources[session]);
  const selected = new Set(draft);
  const query = useQuery({
    ...taskSources(session),
    enabled: selected.size > 0,
    retry: false,
    refetchInterval: ({ state }) =>
      embeddingPollInterval(state.data?.filter(({ id }) => selected.has(id))),
  });
  const work = useAsyncAction();
  if (!selected.size) return null;
  if (query.isError)
    return (
      <div className="task-sources" role="alert">
        <button type="button" onClick={() => void query.refetch()}>
          {t("library.retrySources")}
        </button>
      </div>
    );
  const sources = query.data?.filter(({ id }) => selected.has(id));
  if (!sources?.length) return null;
  return (
    <div className="task-sources" role="group" aria-label={t("knowledgeSources")}>
      {sources.map(({ id, name, ready, embedding }) => (
        <span key={id} title={name}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={knowledgeIcon} />
          </svg>
          <b>{name}</b>
          {!ready && !embedding?.failed && (
            <small>
              {embedding ? t("library.vectorProgress", embedding) : t("library.waiting")}
            </small>
          )}
          {embedding?.failed && (
            <button
              type="button"
              className="retry-embedding"
              disabled={disabled || work.pending}
              aria-label={t("library.retryVector", { name })}
              onClick={() =>
                void work.run(async () => {
                  await command("/knowledge", { action: "retryIndex", id });
                  await query.refetch();
                })
              }
            >
              {t("library.vectorFailed")}
            </button>
          )}
          <button
            type="button"
            disabled={disabled || work.pending}
            aria-label={t("library.unlink", { name })}
            title={t("library.unlink", { name })}
            onClick={() =>
              void work.run(() => updateSources(client, session, { action: "remove", ids: [id] }))
            }
          >
            ×
          </button>
        </span>
      ))}
      {!!work.error && <em role="alert">{t("library.failed")}</em>}
    </div>
  );
};

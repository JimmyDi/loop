import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { embeddingPollInterval } from "../../../shared/knowledge";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { taskSources, updateSources } from "../../lib/task-sources";
import "../../i18n/library";
import "./TaskSources.css";

export const TaskSources = ({ session, disabled }: { session: string; disabled: boolean }) => {
  const { t } = useTranslation();
  const client = useQueryClient();
  const query = useQuery({
    ...taskSources(session),
    retry: false,
    refetchInterval: ({ state }) => embeddingPollInterval(state.data),
  });
  const work = useAsyncAction();
  if (query.isError)
    return (
      <div className="task-sources" role="alert">
        <button type="button" onClick={() => void query.refetch()}>
          {t("library.retrySources")}
        </button>
      </div>
    );
  if (!query.data?.length) return null;
  return (
    <div className="task-sources">
      <strong>{t("library.sources")}</strong>
      {query.data.map(({ id, name, ready, embedding }) => (
        <span key={id} title={name}>
          <b>{name}</b>
          <small>
            {ready
              ? t("library.ready")
              : embedding
                ? !embedding.failed && t("library.vectorProgress", embedding)
                : t("library.waiting")}
          </small>
          {embedding?.failed && (
            <button
              type="button"
              className="retry-embedding"
              disabled={disabled || work.pending}
              aria-label={t("library.retryVector", { name })}
              onClick={() =>
                void work.run(() => updateSources(client, session, { action: "add", ids: [id] }))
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

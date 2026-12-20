import { useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Project } from "../../../shared/protocol";
import { api } from "../../lib/api";
import { ActionButton } from "../ui/ActionButton";
import { Modal } from "../ui/Modal";
import "../../i18n/knowledge";
import "./KnowledgeDialog.css";

type Snapshot = {
  embedding: boolean;
  bases: { id: string; source: string; enabled: boolean; files: number; hybrid: boolean }[];
};

export const KnowledgeDialog = ({
  project,
  onClose,
}: {
  project: Project;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const [source, setSource] = useState("");
  const client = useQueryClient();
  const path = "/workspaces/" + project.id + "/knowledge";
  const queryKey = ["knowledge", project.id];
  const query = useQuery({ queryKey, queryFn: () => api<Snapshot>(path) });
  const change = useMutation({
    mutationFn: (body: { action: string; id?: string; source?: string }) =>
      api<Snapshot>(path, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (result, body) => {
      client.setQueryData(queryKey, result);
      if (body.action === "add") setSource("");
    },
  });
  const busy = change.isPending;
  return createPortal(
    <Modal
      className="knowledge-dialog"
      title={t("knowledgeTitle") + " · " + project.name}
      closeLabel={t("close")}
      onClose={onClose}
      closeDisabled={busy}
    >
      <p>{t("knowledgeHint")}</p>
      {query.data?.embedding && <p>{t("knowledgeRemote")}</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (source.trim() && !busy && query.data)
            change.mutate({ action: "add", source: source.trim() });
        }}
      >
        <input
          aria-label={t("knowledgePath")}
          placeholder="docs/"
          value={source}
          disabled={busy}
          onChange={(event) => setSource(event.target.value)}
        />
        <ActionButton type="submit" disabled={!source.trim() || busy || !query.data}>
          {t("knowledgeAdd")}
        </ActionButton>
      </form>
      {(query.isPending || busy) && <p role="status">{t("loading")}</p>}
      {(change.isError || query.isError) && <p role="alert">{t("knowledgeError")}</p>}
      {query.data?.bases.map((base) => (
        <section key={base.id}>
          <strong>{base.source}</strong>
          <small>
            {t("knowledgeCount", { count: base.files })} ·{" "}
            {t(base.hybrid ? "knowledgeHybrid" : "knowledgeFullText")}
          </small>
          <div>
            {(
              [
                [
                  base.enabled ? "disable" : "enable",
                  base.enabled ? "knowledgeDisable" : "knowledgeEnable",
                ],
                ["refresh", "knowledgeRefresh"],
                ["remove", "knowledgeRemove"],
              ] as const
            ).map(([action, label]) => (
              <ActionButton
                className="ghost"
                key={action}
                disabled={busy}
                onClick={() => change.mutate({ action, id: base.id })}
              >
                {t(label)}
              </ActionButton>
            ))}
          </div>
        </section>
      ))}
    </Modal>,
    document.body,
  );
};

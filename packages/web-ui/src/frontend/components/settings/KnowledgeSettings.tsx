import { useTranslation } from "react-i18next";

import { knowledgeModelsReady, type ModelStatus } from "../../../shared/knowledge";
import { useKnowledgeModels } from "../../hooks/useKnowledgeModels";
import { ActionButton } from "../ui/ActionButton";
import { ResourceInfo } from "./ResourceInfo";
import { VoicePackageProgress } from "./VoicePackageProgress";
import { VoiceSetupStep } from "./VoiceSetupStep";
import "../../i18n/knowledge-settings";
import "./VoiceSettings.css";
import "./VoiceResourcePackages.css";
import "./KnowledgeSettings.css";

const mb = (bytes: number) => Math.round(bytes / 1_000_000) + " MB";

const installationIssue = (status?: ModelStatus) => {
  if (status?.phase !== "error") return;
  if (status.progress?.current === "verify") return "verifyError";
  if (status.error === "assets_unavailable") return "unavailable";
  if (status.error === "disk_space") return "noSpace";
  return "installError";
};

const icons = {
  download: "M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4",
  pause: "M8 5v14m8-14v14",
  resume: "m9 5 10 7-10 7V5Z",
  retry: "M3 11a9 9 0 1 1 2 7M3 5v6h6",
  repair: "M3 11a9 9 0 1 1 2 7M3 5v6h6m0 1 2 2 4-4",
};

export const KnowledgeSettings = () => {
  const { t } = useTranslation();
  const { query, mutation } = useKnowledgeModels();
  const status = query.data;
  const { phase, progress, installed, components = [] } = status ?? {};
  const installing = phase === "installing";
  const paused = phase === "paused";
  const verification = progress?.current === "verify";
  const actions = {
    installing: "pause",
    paused: "resume",
    error: "retry",
    idle: installed ? "repair" : "download",
  } as const;
  const action = actions[phase ?? "idle"];
  const actionLabel = t("knowledgeSettings." + action);
  const issue = query.isError
    ? "readError"
    : mutation.isError
      ? "installError"
      : installationIssue(status);
  const ready = knowledgeModelsReady(status) && !issue;
  const verifyFailed = issue === "verifyError";
  const message = issue && t("knowledgeSettings." + issue);
  return (
    <div className="voice-settings knowledge-settings">
      <h3 className="settings-section-title">{t("libraryTitle")}</h3>
      <p>{t("knowledgeSettings.privacy")}</p>
      <ol className="voice-setup-steps" aria-label={t("knowledgeSettings.steps")}>
        <VoiceSetupStep
          number={1}
          title={t("knowledgeSettings.models")}
          complete={ready || verification}
          loading={query.isPending || (installing && !verification && !query.isError)}
          failed={!!issue && !verifyFailed}
          actions={
            query.isError ? (
              <ActionButton disabled={query.isFetching} onClick={() => void query.refetch()}>
                {t("knowledgeSettings.refresh")}
              </ActionButton>
            ) : status && !(verification && installing) ? (
              <ActionButton
                className="icon ghost"
                aria-label={actionLabel}
                title={actionLabel}
                disabled={mutation.isPending}
                onClick={() => mutation.mutate(installing ? "pauseModels" : "installModels")}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d={icons[action]} />
                </svg>
              </ActionButton>
            ) : null
          }
        >
          {status && (
            <div className="voice-resource-packages knowledge-packages">
              {components.map(({ role, name, bytes, active, received }) => {
                const complete = ready || (!active && received === bytes);
                const loading = active && installing && !query.isError;
                const failed = active && phase === "error";
                const label = t("knowledgeSettings." + role);
                const state = failed ? "checkFailed" : complete ? "completed" : "incomplete";
                return (
                  <div className="voice-resource-package" key={role}>
                    <VoicePackageProgress
                      label={loading ? label : label + " · " + t("voice." + state)}
                      complete={complete}
                      loading={loading}
                      failed={failed}
                      error={failed ? message : undefined}
                      received={received}
                      total={bytes}
                    />
                    <div className="knowledge-model-caption">
                      <span>{label}</span>
                      <div className="knowledge-model-size">
                        <span>{mb(bytes)}</span>
                        <ResourceInfo label={t("knowledgeSettings.modelInfo", { label })}>
                          {name}
                        </ResourceInfo>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {(installing || paused) && !verification && (
            <p role="status">
              {paused && t("knowledgeSettings.paused") + " "}
              {progress
                ? mb(progress.received) + " / " + mb(progress.total)
                : installing && t("knowledgeSettings.preparing")}
            </p>
          )}
          {message && !verifyFailed && <p role="alert">{message}</p>}
        </VoiceSetupStep>
        <VoiceSetupStep
          number={2}
          title={t("knowledgeSettings.verify")}
          complete={ready}
          loading={verification && installing && !query.isError}
          failed={verifyFailed}
        >
          {verifyFailed ? (
            <p role="alert">{message}</p>
          ) : (
            <p role="status">
              {t(
                ready
                  ? "knowledgeSettings.ready"
                  : verification && installing
                    ? "knowledgeSettings.verifying"
                    : "knowledgeSettings.automatic",
              )}
            </p>
          )}
        </VoiceSetupStep>
      </ol>
    </div>
  );
};

import { useTranslation } from "react-i18next";

import { knowledgeModelsReady, type ModelStatus } from "../../../shared/knowledge";
import { useKnowledgeModels } from "../../hooks/useKnowledgeModels";
import { ActionButton } from "../ui/ActionButton";
import { resourceActionIcons } from "./resource-action-icons";
import { ResourceInfo } from "./ResourceInfo";
import { VoicePackageProgress } from "./VoicePackageProgress";
import { VoiceSetupStep } from "./VoiceSetupStep";
import "./VoiceSettings.css";
import "./VoiceResourceActions.css";
import "./VoiceResourcePackages.css";
import "./KnowledgeSettings.css";

const mb = (bytes: number) => Math.round(bytes / 1_000_000) + " MB";

const installationIssue = (status?: ModelStatus) => {
  if (status?.phase !== "error") return;
  if (status.error === "download_timeout") return "timeout";
  if (status.error === "disk_space") return "noSpace";
  if (status.progress?.current === "verify") return "verifyError";
  if (status.error === "assets_unavailable") return "unavailable";
  if (status.error === "invalid_manifest" || status.error === "invalid_resource")
    return "invalidFiles";
  return "installError";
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
  const controls = [
    { icon: action, command: installing ? "pauseModels" : "installModels" },
    ...(knowledgeModelsReady(status)
      ? [{ icon: "uninstall", command: "uninstallModels" } as const]
      : []),
  ] as const;
  const uninstallFailed = mutation.isError && mutation.variables === "uninstallModels";
  const issue = query.isError
    ? "readError"
    : mutation.isError && !uninstallFailed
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
              <div className="voice-settings-actions">
                {controls.map(({ icon, command }) => {
                  const label = t("knowledgeSettings." + icon);
                  return (
                    <span className="voice-settings-action" title={label} key={icon}>
                      <ActionButton
                        className="icon ghost"
                        aria-label={label}
                        title={label}
                        disabled={mutation.isPending}
                        onClick={() => mutation.mutate(command)}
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
                          <path d={resourceActionIcons[icon]} />
                        </svg>
                      </ActionButton>
                    </span>
                  );
                })}
              </div>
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
          {uninstallFailed && !message && (
            <p role="alert">{t("knowledgeSettings.uninstallError")}</p>
          )}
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

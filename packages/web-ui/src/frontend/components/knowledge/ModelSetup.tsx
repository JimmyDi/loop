import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModelStatus } from "../../../shared/knowledge";
import type { useLibrary } from "./useLibrary";
import "../../i18n/library";
import "./ModelSetup.css";

const mb = (size: number) => Math.round(size / 1_000_000) + " MB";

export const ModelSetup = ({
  status,
  manage,
  inline = false,
}: {
  status: ModelStatus;
  manage: ReturnType<typeof useLibrary>["manage"];
  inline?: boolean;
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(inline);
  const { phase, progress, installed, components } = status;
  const bytes = components.reduce((sum, item) => sum + item.bytes, 0);
  const downloading = phase === "installing";
  const details = expanded || phase !== "idle";
  return (
    <section className="knowledge-models" data-compact={installed && !details}>
      <div>
        <strong>{t(installed ? "library.localReady" : "library.setup")}</strong>
        {!inline && phase === "idle" && (
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded
              ? t("library.collapse")
              : installed
                ? t("library.details")
                : t("library.showDownload", { size: mb(bytes) })}
          </button>
        )}
      </div>
      {details && (
        <>
          <p>{t("library.localNote")}</p>
          {components.map((item) => (
            <div key={item.role}>
              <span>
                {t("library." + item.role)} · {item.name}
              </span>
              <span>{mb(item.bytes)}</span>
            </div>
          ))}
          {downloading && (
            <div role="status">
              <span>
                {progress?.current === "verify"
                  ? t("library.verifying")
                  : progress
                    ? mb(progress.received) + " / " + mb(progress.total)
                    : t("library.preparing")}
              </span>
              <progress value={progress?.received} max={progress?.total} />
            </div>
          )}
          {phase === "error" && (
            <p role="alert">
              {t(
                status.error === "assets_unavailable"
                  ? "library.unavailable"
                  : status.error === "disk_space"
                    ? "library.noSpace"
                    : "library.installError",
              )}
            </p>
          )}
          <button
            type="button"
            className="primary"
            onClick={() => {
              if (!inline) setExpanded(false);
              manage(downloading ? "pauseModels" : "installModels");
            }}
          >
            {t(
              downloading
                ? "library.pause"
                : phase === "paused"
                  ? "library.resume"
                  : phase === "error"
                    ? "library.retry"
                    : installed
                      ? "library.repair"
                      : "library.download",
            )}
          </button>
        </>
      )}
    </section>
  );
};

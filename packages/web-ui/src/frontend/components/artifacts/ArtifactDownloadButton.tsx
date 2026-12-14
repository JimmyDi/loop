import { useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { artifactHref } from "../../../shared/artifacts";
import type { ArtifactRef } from "../../../shared/artifacts";
import { artifactDownloadIcon } from "../../lib/artifact-icon";
import {
  artifactDownloadEvent,
  hasDesktopArtifactDownloads,
  openArtifactDownloads,
} from "../../lib/desktop-artifact-download";
import { ActionButton } from "../ui/ActionButton";
import { IconActionButton } from "../ui/IconActionButton";
import "./ArtifactDownloadButton.css";

const downloadLink = (files: ArtifactRef[]) => {
  const first = files[0];
  if (!first) return;
  if (files.length === 1) return { href: artifactHref(first), download: first.name };
  const ids = new URLSearchParams(files.map((file) => ["id", file.artifactId]));
  return {
    href: "/api/sessions/" + first.sessionId + "/artifacts/archive?" + ids,
    download: "artifacts.tar",
  };
};

type DownloadStatus = "idle" | "complete" | "failed";
const checkIcon = "m5 12 4 4L19 6";

export const ArtifactDownloadButton = ({
  files,
  disabled,
}: {
  files: ArtifactRef[];
  disabled: boolean;
}) => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<DownloadStatus>("idle");
  const [locked, setLocked] = useState(false);
  const [folderError, setFolderError] = useState(false);
  const [requestId, setRequestId] = useState(() =>
    hasDesktopArtifactDownloads() ? crypto.randomUUID() : undefined,
  );
  const cooldown = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef(new Map<string, ReturnType<typeof setTimeout> | undefined>());

  useEffect(() => {
    const requests = pending.current;
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; status?: string }>).detail;
      if (!detail?.id || !requests.has(detail.id)) return;
      if (detail.status === "started") {
        clearTimeout(requests.get(detail.id));
        requests.set(detail.id, undefined);
      }
      if (detail.status === "complete" || detail.status === "failed") {
        clearTimeout(requests.get(detail.id));
        requests.delete(detail.id);
        setStatus(detail.status);
        setFolderError(false);
      }
    };
    window.addEventListener(artifactDownloadEvent, listener);
    return () => {
      window.removeEventListener(artifactDownloadEvent, listener);
      clearTimeout(cooldown.current);
      for (const timer of requests.values()) clearTimeout(timer);
      requests.clear();
    };
  }, []);

  const requestDownload = (event: MouseEvent<HTMLAnchorElement>) => {
    if (cooldown.current !== undefined) {
      event.preventDefault();
      return;
    }
    setLocked(true);
    cooldown.current = setTimeout(() => {
      cooldown.current = undefined;
      setLocked(false);
      if (requestId) setRequestId(crypto.randomUUID());
    }, 3000);
    if (requestId) {
      const timer = setTimeout(() => {
        pending.current.delete(requestId);
        setStatus("failed");
        setFolderError(false);
      }, 30_000);
      pending.current.set(requestId, timer);
    }
  };

  const openFolder = async () => {
    try {
      await openArtifactDownloads();
      setStatus((current) => (current === "complete" ? "idle" : current));
    } catch {
      setFolderError(true);
    }
  };

  const link = downloadLink(files);
  if (link && requestId) {
    link.href += (link.href.includes("?") ? "&" : "?") + "downloadRequest=" + requestId;
  }
  return (
    <div className="artifact-download-button" data-locked={locked}>
      <IconActionButton
        label={t("artifacts.download")}
        icon={locked ? checkIcon : artifactDownloadIcon}
        disabled={disabled}
        tooltipPlacement="bottom"
        link={link && { ...link, "aria-disabled": locked || undefined, onClick: requestDownload }}
      />
      <span className="artifact-download-live" role="status">
        {locked ? t("artifacts.downloadRequested") : null}
      </span>
      {(status === "complete" || status === "failed") &&
        createPortal(
          <div className="artifact-download-toast">
            <span role="status">
              {t(status === "complete" ? "artifacts.downloadComplete" : "artifacts.downloadFailed")}
            </span>
            {status === "complete" && (
              <button
                type="button"
                className="artifact-download-folder"
                onClick={() => void openFolder()}
              >
                {t("artifacts.openDownloads")}
              </button>
            )}
            <ActionButton
              className="icon ghost"
              aria-label={t("close")}
              onClick={() => setStatus("idle")}
            >
              ×
            </ActionButton>
            {folderError && <span role="alert">{t("artifacts.openDownloadsFailed")}</span>}
          </div>,
          document.body,
        )}
    </div>
  );
};

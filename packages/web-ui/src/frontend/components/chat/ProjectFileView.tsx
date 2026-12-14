import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../../lib/api";
import type { highlightProjectFile } from "../../lib/project-file-highlight";
import { projectFilesUrl } from "../../lib/project-files";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import type { ProjectFilePreview } from "../../../shared/project-files";
import "../../i18n/project-files";
import "./ProjectFileView.css";

export const ProjectFileView = ({
  sessionId,
  path,
  visible,
}: {
  sessionId: string;
  path: string;
  visible: boolean;
}) => {
  const { t } = useTranslation();
  const [imageFailed, setImageFailed] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const player = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<number[]>([]);
  const [highlighter, setHighlighter] = useState<typeof highlightProjectFile>();
  const [highlightFailed, setHighlightFailed] = useState(false);
  const preview = useRef<HTMLPreElement>(null);
  const offset = pages.at(-1) ?? 0;
  const query = useQuery({
    queryKey: ["project-file-preview", sessionId, path, offset],
    queryFn: ({ signal }) =>
      api<ProjectFilePreview>(projectFilesUrl(sessionId, "/preview", path, offset), { signal }),
    enabled: visible,
    placeholderData: keepPreviousData,
    gcTime: 30_000,
    retry: false,
  });
  const text = query.data?.kind === "text" ? query.data.text : "";
  const loadingHighlighter =
    visible && !!text && text.length <= 64 * 1024 && !highlighter && !highlightFailed;
  useEffect(() => {
    if (!loadingHighlighter) return;
    let active = true;
    void import("../../lib/project-file-highlight").then(
      (module) => {
        if (active) setHighlighter(() => module.highlightProjectFile);
      },
      () => {
        if (active) setHighlightFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [loadingHighlighter]);
  const highlighted = useMemo(() => highlighter?.(path, text), [highlighter, path, text]);
  useEffect(() => {
    if (!query.isPlaceholderData) preview.current?.parentElement?.scrollTo(0, 0);
  }, [offset, query.isPlaceholderData]);

  useEffect(() => {
    if (visible) return;
    const media = player.current?.querySelector<HTMLMediaElement>("audio, video");
    if (media && !media.paused) media.pause();
  }, [visible]);

  if (query.isPending) return <p role="status">{t("loading")}</p>;
  if (query.isError)
    return (
      <div>
        <ErrorNotice error={query.error} />
        <ActionButton onClick={() => void query.refetch()}>{t("retry")}</ActionButton>
        {!!offset && (
          <ActionButton onClick={() => setPages([])}>{t("projectFiles.firstPage")}</ActionButton>
        )}
      </div>
    );
  switch (query.data.kind) {
    case "text": {
      const { nextOffset } = query.data;
      const paged = offset > 0 || nextOffset !== undefined;
      return (
        <>
          {paged && (
            <nav className="project-file-pagination" aria-label={t("projectFiles.preview")}>
              <ActionButton
                disabled={!offset || query.isPlaceholderData}
                onClick={() => setPages((current) => current.slice(0, -1))}
              >
                {t("projectFiles.previousPage")}
              </ActionButton>
              <span role="status">
                {query.isPlaceholderData
                  ? t("loading")
                  : t("projectFiles.page", { number: pages.length + 1 })}
              </span>
              <ActionButton
                disabled={nextOffset === undefined || query.isPlaceholderData}
                onClick={() => {
                  if (nextOffset !== undefined) setPages((current) => [...current, nextOffset]);
                }}
              >
                {t("projectFiles.nextPage")}
              </ActionButton>
            </nav>
          )}
          {!!text && !loadingHighlighter && highlighted === undefined && (
            <p className="project-file-plain-text">{t("projectFiles.plainText")}</p>
          )}
          <pre ref={preview} className="project-file-code" tabIndex={0}>
            {highlighted === undefined ? (
              <code>{text || t("projectFiles.emptyFile")}</code>
            ) : (
              <code dangerouslySetInnerHTML={{ __html: highlighted }} />
            )}
          </pre>
        </>
      );
    }
    case "image":
      return imageFailed ? (
        <p role="alert">{t("filePreview.failed")}</p>
      ) : (
        <img
          src={"/api" + projectFilesUrl(sessionId, "/image", path)}
          alt={path.split("/").at(-1)}
          onError={() => setImageFailed(true)}
        />
      );
    case "audio":
    case "video": {
      const src = "/api" + projectFilesUrl(sessionId, "/media", path);
      const name = path.split("/").at(-1);
      const onError = () => setMediaFailed(true);
      return (
        <div className="project-file-player" ref={player}>
          {mediaFailed ? (
            <p role="alert">{t("projectFiles.mediaFailed")}</p>
          ) : query.data.kind === "audio" ? (
            <audio controls preload="metadata" src={src} aria-label={name} onError={onError} />
          ) : (
            <video
              controls
              playsInline
              preload="metadata"
              src={src}
              aria-label={name}
              onError={onError}
            />
          )}
        </div>
      );
    }
    case "too-large":
      return <p>{t("projectFiles.tooLarge")}</p>;
    case "unsupported":
      return <p>{t("projectFiles.unsupported")}</p>;
  }
};

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { artifactHref, artifactType } from "../../../shared/artifacts";
import type { ArtifactRef } from "../../../shared/artifacts";
import { isTextFileName, isPlainText } from "../../../shared/prompt-files";
import "./ArtifactPreview.css";

export const ArtifactPreview = ({
  preview,
  visible = true,
}: {
  preview: ArtifactRef;
  visible?: boolean;
}) => {
  const { t } = useTranslation();
  const href = artifactHref(preview);
  const canReadText = isTextFileName(preview.name);
  const [text, setText] = useState<{ href: string; content?: string }>();
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (visible) return;
    const media = content.current?.querySelector<HTMLMediaElement>("audio, video");
    if (media && !media.paused) media.pause();
  }, [visible]);
  useEffect(() => {
    if (!canReadText) return;
    const abort = new AbortController();
    void fetch(href, { headers: { Range: "bytes=0-262143" }, signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unavailable preview");
        const content = new TextDecoder("utf-8", { fatal: response.status !== 206 }).decode(
          await response.arrayBuffer(),
        );
        if (isPlainText(content) && !abort.signal.aborted) setText({ href, content });
        else if (!abort.signal.aborted) setText({ href });
      })
      .catch(() => {
        if (!abort.signal.aborted) setText({ href });
      });
    return () => abort.abort();
  }, [href, canReadText]);
  const src = href + "?preview=1";
  const type = artifactType(preview.name);
  return (
    <div className="artifact-preview">
      <div className="artifact-preview-actions">
        <a href={href}>{t("artifacts.download")}</a>
      </div>
      <div className="artifact-preview-content" data-type={type} ref={content}>
        {type === "image" && <img src={src} alt={preview.name} />}
        {type === "video" && <video src={src} controls aria-label={preview.name} />}
        {type === "audio" && <audio src={src} controls aria-label={preview.name} />}
        {type === "pdf" && <iframe src={src} title={preview.name} />}
        {canReadText && text?.href !== href && <p role="status">{t("loading")}</p>}
        {canReadText && text?.href === href && text.content !== undefined && (
          <pre>{text.content}</pre>
        )}
      </div>
    </div>
  );
};

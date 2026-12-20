import { useState } from "react";
import { useTranslation } from "react-i18next";

import { filePreviewType } from "../../../shared/message-files";
import { FileCard } from "./FileCard";
import "./MessageFiles.css";

export const MessageFiles = ({
  files,
  sessionId,
}: {
  sessionId?: string;
  files: { href: string; label: string }[];
}) => {
  const { t } = useTranslation();
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  if (!files.length) return null;
  return (
    <div className="message-files">
      {files.map(({ href, label }, index) => {
        const path = new URLSearchParams(href.slice(href.indexOf("?") + 1)).get("path") ?? "";
        const name = path.replaceAll("\\", "/").split("/").at(-1) ?? label;
        const type = filePreviewType(path);
        const preview = href + "&preview=1";
        return (
          <section className="message-file" key={href + index} aria-label={label || name}>
            {sessionId && <FileCard sessionId={sessionId} name={name} href={href} path={path} />}
            {(!sessionId || type === "pdf") && (
              <div className="message-file-header">
                {!sessionId && <span title={name}>{label || name}</span>}
                {type === "pdf" && (
                  <a href={preview} target="_blank" rel="noopener noreferrer">
                    {t("filePreview.open")}
                  </a>
                )}
                <a href={href} download={name}>
                  {t("filePreview.download")}
                </a>
              </div>
            )}
            {type === "audio" && (
              <audio
                controls
                preload="none"
                src={preview}
                aria-label={label || name}
                onError={() => setFailed((current) => ({ ...current, [href]: true }))}
              />
            )}
            {type === "video" && (
              <video
                controls
                playsInline
                preload="none"
                src={preview}
                aria-label={label || name}
                onError={() => setFailed((current) => ({ ...current, [href]: true }))}
              />
            )}
            {failed[href] && <p role="alert">{t("filePreview.failed")}</p>}
          </section>
        );
      })}
    </div>
  );
};

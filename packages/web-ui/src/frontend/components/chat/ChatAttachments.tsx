import { useTranslation } from "react-i18next";

import type { PromptImage } from "../../../shared/prompt-images";
import type { PromptFile } from "../../../shared/prompt-files";
import { artifactHref, artifactType, attachmentHref } from "../../../shared/artifacts";
import type { ArtifactRef, ArtifactType } from "../../../shared/artifacts";
import { uploadHref } from "../../../shared/attachment-uploads";
import { ActionButton } from "../ui/ActionButton";
import { FileTypeIcon } from "../ui/FileTypeIcon";
import { MessageThumbnail } from "./MessageThumbnail";
import "./ChatAttachments.css";

const imageName = (image: PromptImage, fallback: string) => {
  const subtype = image.mimeType.split("/")[1];
  return image.name || (subtype ? fallback + "." + subtype : fallback);
};

export const ChatAttachments = ({
  images,
  files,
  artifacts = [],
  sessionId,
  draft,
  disabled = false,
}: {
  images: PromptImage[];
  files: PromptFile[];
  artifacts?: ArtifactRef[];
  sessionId?: string;
  disabled?: boolean;
  draft?: {
    remove(index: number): void;
    removeFile(index: number): void;
    removeArtifact(index: number): void;
  };
}) => {
  const { t } = useTranslation();
  const cards = [
    ...images.map((image, index) => {
      const alt = t("imageAttachment", { index: index + 1 });
      const src = "data:" + image.mimeType + ";base64," + image.data;
      return {
        key: "image-" + index,
        name: imageName(image, alt),
        type: "image" as ArtifactType,
        preview: draft ? <img src={src} alt={alt} /> : <MessageThumbnail src={src} alt={alt} />,
        removeLabel: t("removeImage", { index: index + 1 }),
        remove: () => draft?.remove(index),
      };
    }),
    ...files.map((file, index) => ({
      key: "file-" + index,
      name: file.name,
      type: artifactType(file.name),
      preview: <pre>{file.text}</pre>,
      removeLabel: t("removeFile", { name: file.name }),
      remove: () => draft?.removeFile(index),
    })),
    ...(draft || sessionId ? artifacts : []).map((artifact, index) => ({
      key: artifact.sessionId + "/" + artifact.artifactId,
      name: artifact.name,
      type: artifactType(artifact.name),
      href: sessionId
        ? attachmentHref(sessionId, artifact)
        : artifact.uploaded
          ? uploadHref(artifact.sessionId, artifact.artifactId)
          : artifactHref(artifact),
      removeLabel: t("removeFile", { name: artifact.name }),
      remove: () => draft?.removeArtifact(index),
    })),
  ];
  if (!cards.length) return null;
  return (
    <div className="chat-attachments" data-draft={!!draft}>
      {cards.map((card) => {
        const dot = card.name.lastIndexOf(".");
        const label = (
          <>
            <FileTypeIcon type={card.type} />
            <span className="chat-attachment-stem">
              {dot > 0 ? card.name.slice(0, dot) : card.name}
            </span>
            {dot > 0 && <span className="chat-attachment-extension">{card.name.slice(dot)}</span>}
          </>
        );
        return (
          <div className="chat-attachment-card" key={card.key}>
            {"href" in card ? (
              <a
                className="chat-attachment-label"
                href={card.href}
                title={card.name}
                aria-label={card.name}
              >
                {label}
              </a>
            ) : (
              <details>
                <summary className="chat-attachment-label" title={card.name} aria-label={card.name}>
                  {label}
                </summary>
                {card.preview}
              </details>
            )}
            {draft && (
              <ActionButton
                className="chat-attachment-remove"
                disabled={disabled}
                aria-label={card.removeLabel}
                onClick={card.remove}
              >
                ×
              </ActionButton>
            )}
          </div>
        );
      })}
    </div>
  );
};

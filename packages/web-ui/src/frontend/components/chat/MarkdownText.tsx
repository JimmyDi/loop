import { lazy, memo, Suspense, useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { KnowledgeSource } from "../../../shared/knowledge";
import { decorateCitations, openCitation } from "../../lib/knowledge-citations";
import { cardFormat } from "../../../shared/message-files";
import { MessageImageContext } from "../../lib/message-image-context";
import { isRemoteClient } from "../../lib/remote-session";
import { useCopy } from "../../hooks/useCopy";
import { useMermaid } from "../../hooks/useMermaid";
import { useMarkdown } from "../../hooks/useMarkdown";
import "./MarkdownText.css";
import "./MarkdownHighlight.css";

const MessageImageGallery = lazy(() =>
  import("./MessageImageGallery").then(({ MessageImageGallery }) => ({
    default: MessageImageGallery,
  })),
);

const MessageFiles = lazy(() =>
  import("./MessageFiles").then(({ MessageFiles }) => ({ default: MessageFiles })),
);

const MarkdownTextView = ({
  text,
  streaming = false,
  sources,
  onCitationPreview,
}: {
  text: string;
  streaming?: boolean;
  sources?: KnowledgeSource[];
  onCitationPreview?: (anchor?: HTMLButtonElement) => void;
}) => {
  const sessionId = useContext(MessageImageContext);
  const local = !!sessionId && !isRemoteClient();
  const { t } = useTranslation();
  const [fileOpenFailed, setFileOpenFailed] = useState(false);
  const { copy, status } = useCopy();
  const html = useMarkdown(text, t("copy"), t("table"));
  const { markup, images, files } = useMemo(() => {
    const root = document.createElement("div");
    root.innerHTML = html;
    if (local && sources?.length) {
      decorateCitations(root, sources, (start, end) =>
        t(start === end ? "filePreview.citationLine" : "filePreview.citationLines", { start, end }),
      );
    }
    const images = [...root.querySelectorAll("img[src]")].map((image) => ({
      src: image.getAttribute("src")!,
      alt: image.getAttribute("alt") ?? "",
    }));
    for (const image of root.querySelectorAll("img[src]")) image.remove();
    const files: { href: string; label: string }[] = [];
    for (const anchor of root.querySelectorAll("a[data-session-file]")) {
      const url = new URL(anchor.getAttribute("href")!, "http://localhost");
      const path = url.searchParams.get("path") ?? "";
      if (local) anchor.setAttribute("title", path + url.hash);
      if (local && (!cardFormat(path) || url.hash)) continue;
      const paragraph = anchor.parentElement;
      const standalone =
        paragraph?.tagName.toLowerCase() === "p" &&
        [...paragraph.childNodes].every((node) =>
          node.nodeType === 3
            ? !node.textContent?.trim()
            : node.nodeType === 1 && (node as Element).matches("a[data-session-file], br"),
        );
      if (standalone) {
        files.push({ href: anchor.getAttribute("href")!, label: anchor.textContent ?? "" });
        anchor.remove();
      } else if (!local) {
        anchor.setAttribute("download", "");
      }
    }
    for (const element of root.querySelectorAll("p,a"))
      if (!element.textContent?.trim() && !element.children.length) element.remove();
    return { markup: { __html: root.innerHTML }, images, files };
  }, [html, local, sources, t]);
  const ref = useMermaid(markup.__html, streaming);

  const preview = (target: EventTarget) => {
    const button = (target as Element).closest<HTMLButtonElement>("button.knowledge-citation");
    if (button) onCitationPreview?.(button);
  };

  return (
    <div className="markdown-container">
      <div
        ref={ref}
        className="markdown-text"
        dangerouslySetInnerHTML={markup}
        onMouseOver={onCitationPreview && ((event) => preview(event.target))}
        onMouseOut={onCitationPreview && (() => onCitationPreview())}
        onFocus={onCitationPreview && ((event) => preview(event.target))}
        onBlur={onCitationPreview && (() => onCitationPreview())}
        onClick={(event) => {
          const target = event.target as Element;
          const citation = target.closest<HTMLButtonElement>("button.knowledge-citation");
          if (local && sessionId && citation && sources) {
            onCitationPreview?.();
            openCitation(sessionId, citation, sources);
            return;
          }
          const href = target.closest("a[data-session-file]")?.getAttribute("href");
          if (local && sessionId && href) {
            event.preventDefault();
            setFileOpenFailed(false);
            void import("../../lib/open-message-path")
              .then(({ openMessagePath }) => openMessagePath(sessionId, href))
              .catch(() => setFileOpenFailed(true));
            return;
          }
          const button = target.closest(".markdown-code-copy");
          const code = button?.parentElement?.querySelector("code")?.textContent;

          if (code !== null && code !== undefined) void copy(code);
        }}
      />
      {fileOpenFailed && <p role="alert">{t("filePreview.actionError")}</p>}
      {images.length > 0 && (
        <Suspense fallback={null}>
          <MessageImageGallery images={images} />
        </Suspense>
      )}
      {files.length > 0 && (
        <Suspense fallback={null}>
          <MessageFiles files={files} sessionId={local ? sessionId : undefined} />
        </Suspense>
      )}
      <span className="sr-only" aria-live="polite">
        {status !== "copy" ? t(status) : ""}
      </span>
    </div>
  );
};

export const MarkdownText = memo(MarkdownTextView);

import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { readProjectFileText } from "../../lib/project-files";
import type { WorkspaceTabContent } from "../../lib/workspace-tab-content";
import { ActionButton } from "../ui/ActionButton";
import { CopyButton } from "../ui/CopyButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import { FileWrapToggle } from "./FileWrapToggle";
import { LinkedFilePath } from "./LinkedFilePath";
import { ProjectFileView } from "./ProjectFileView";
import "./LinkedFilePanel.css";

export const LinkedFilePanel = ({
  sessionId,
  visible,
  content,
}: {
  sessionId: string;
  visible: boolean;
  content: Extract<WorkspaceTabContent, { kind: "linked-file" }>;
}) => {
  const { t } = useTranslation();
  const [wrap, setWrap] = useState(true);
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const previewId = useId();
  const { path, line, link, error } = content;
  const [mode, setMode] = useState<{ jump?: string; enabled: boolean }>();
  const markdown = /[.](?:md|markdown|mdown|mkd|mkdn)$/i.test(path);
  const preview = mode && mode.jump === content.jump ? mode.enabled : !line;
  const renderingMarkdown = markdown && preview;
  const wrapSource = !renderingMarkdown && wrap;
  const unavailable = (
    <div className="linked-file-unavailable" role="status">
      <svg
        aria-hidden="true"
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      >
        <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm8 0v6h5" />
      </svg>
      <strong>{t("projectFiles.cannotOpen")}</strong>
      <span>{t("projectFiles.checkPath")}</span>
    </div>
  );
  return (
    <section className="linked-file-panel">
      <header ref={setHeader}>
        {visible && <LinkedFilePath key={path} path={path} line={line} />}
        {link && markdown && (
          <ActionButton
            className="linked-file-markdown-toggle icon ghost"
            title={t("projectFiles.markdownPreview")}
            aria-label={t("projectFiles.markdownPreview")}
            aria-controls={previewId}
            aria-pressed={preview}
            onClick={() => setMode({ jump: content.jump, enabled: !preview })}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <rect x="2" y="5" width="20" height="14" rx="2" />
              <path d="M5.5 15V9l3 4 3-4v6M17 9v6m-2.5-2.5L17 15l2.5-2.5" />
            </svg>
          </ActionButton>
        )}
        {link && (
          <FileWrapToggle
            previewId={previewId}
            disabled={renderingMarkdown}
            wrap={wrapSource}
            onToggle={() => setWrap((current) => !current)}
          />
        )}
      </header>
      <div id={previewId} className="project-files-preview" data-wrap={wrapSource}>
        {link ? (
          <ProjectFileView
            key={content.jump ?? link}
            sessionId={sessionId}
            visible={visible}
            path={path}
            link={link}
            navigation={content}
            textAction={(text, paged) =>
              header &&
              createPortal(
                <CopyButton
                  label={t("projectFiles.copyAll")}
                  cooldownMs={3000}
                  text={paged ? () => readProjectFileText(sessionId, path, link) : text}
                />,
                header,
              )
            }
            markdownPreview={markdown ? preview : undefined}
            unavailable={unavailable}
          />
        ) : (
          <ErrorNotice error={error} />
        )}
      </div>
    </section>
  );
};

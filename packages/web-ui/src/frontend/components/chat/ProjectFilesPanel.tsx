import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useProjectFilesSplit } from "../../hooks/useProjectFilesSplit";
import { ActionButton } from "../ui/ActionButton";
import { ProjectFileBreadcrumbs } from "./ProjectFileBreadcrumbs";
import { ProjectFileView } from "./ProjectFileView";
import { ProjectFilesTree } from "./ProjectFilesTree";
import "./ProjectFilesPanel.css";

const fileTreeIcon =
  "M3 11h5l2 2h7v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M7 8V6a2 2 0 0 1 2-2h4l2 2h4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-2";

export const ProjectFilesPanel = ({
  sessionId,
  visible,
}: {
  sessionId: string;
  visible: boolean;
}) => {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string>();
  const [treeOpen, setTreeOpen] = useState(true);
  const [wrap, setWrap] = useState(true);
  const previewId = useId();
  const treeId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [locate, setLocate] = useState<{ path: string }>();
  const reveal = (path: string) => {
    setTreeOpen(true);
    setLocate({ path });
  };
  const split = useProjectFilesSplit(() => {
    setTreeOpen(false);
    toggle.current?.focus();
  });
  const treeLabel = t(treeOpen ? "projectFiles.hideTree" : "projectFiles.showTree");
  return (
    <div className="project-files">
      <header className="project-files-header">
        <ProjectFileBreadcrumbs path={selected} reveal={reveal} />
        {selected && (
          <ActionButton
            className="ghost project-files-reveal"
            aria-label={t("projectFiles.reveal")}
            title={t("projectFiles.reveal")}
            onClick={() => reveal(selected)}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="6" />
              <path d="M12 3v5m0 8v5M3 12h5m8 0h5" />
            </svg>
          </ActionButton>
        )}
        <ActionButton
          className="project-files-wrap-toggle icon ghost"
          aria-label={t("projectFiles.wrapLines")}
          aria-pressed={wrap}
          aria-controls={previewId}
          title={t("projectFiles.wrapLines")}
          onClick={() => setWrap((current) => !current)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 6h16M4 11h13a3.5 3.5 0 0 1 0 7h-5m3-3-3 3 3 3M4 16h4" />
          </svg>
        </ActionButton>
        <ActionButton
          ref={toggle}
          className="project-files-tree-toggle icon ghost"
          aria-label={treeLabel}
          aria-expanded={treeOpen}
          aria-controls={treeId}
          title={treeLabel}
          onClick={() => setTreeOpen((open) => !open)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={fileTreeIcon} />
          </svg>
        </ActionButton>
      </header>
      <div className="project-files-body" data-tree-open={treeOpen} style={split.style}>
        <section
          id={previewId}
          className="project-files-preview"
          aria-label={t("projectFiles.preview")}
          data-wrap={wrap}
        >
          {selected ? (
            <ProjectFileView
              key={selected}
              sessionId={sessionId}
              path={selected}
              visible={visible}
            />
          ) : (
            <div className="project-files-prompt">
              <svg
                viewBox="0 0 24 24"
                width="32"
                height="32"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={fileTreeIcon} />
              </svg>
              <h2>{t("projectFiles.openFile")}</h2>
              <p>{t("projectFiles.selectFile")}</p>
            </div>
          )}
        </section>
        {treeOpen && (
          <div
            className="project-files-resizer"
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t("projectFiles.resizeTree")}
            aria-controls={treeId}
            aria-valuemin={0}
            aria-valuemax={100}
            {...split.separator}
          />
        )}
        <ProjectFilesTree
          id={treeId}
          sessionId={sessionId}
          open={treeOpen}
          visible={visible}
          onOpen={() => setTreeOpen(true)}
          selected={selected}
          select={setSelected}
          locate={locate}
        />
      </div>
    </div>
  );
};

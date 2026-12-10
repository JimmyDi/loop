import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import "../../i18n/project-files";
import "./ProjectFileBreadcrumbs.css";

export const ProjectFileBreadcrumbs = ({
  path,
  reveal,
}: {
  path?: string;
  reveal(path: string): void;
}) => {
  const { t } = useTranslation();
  const nav = useRef<HTMLElement>(null);
  const full = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const parts = path?.split("/") ?? [];
  const last = parts.length - 1;
  const collapse = overflows && parts.length > 2;

  useLayoutEffect(() => {
    const available = nav.current;
    const track = full.current;
    if (!available || !track) return;
    const measure = () => {
      const width = available.getBoundingClientRect().width;
      if (width) setOverflows(track.getBoundingClientRect().width > width);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(available);
    observer.observe(track);
    return () => observer.disconnect();
  }, [path]);

  const crumb = (part: string, index: number, measure = false) => {
    const prefix = parts.slice(0, index + 1).join("/");
    return (
      <span className="project-file-crumb" key={prefix}>
        {index > 0 && <span aria-hidden="true">/</span>}
        {index === last ? (
          <span className="project-file-crumb-label" aria-current={measure ? undefined : "page"}>
            {part}
          </span>
        ) : measure ? (
          <span className="project-file-crumb-label project-file-crumb-directory">{part}</span>
        ) : (
          <button
            type="button"
            className="project-file-crumb-label project-file-crumb-directory"
            onClick={() => reveal(prefix)}
          >
            {part}
          </button>
        )}
      </span>
    );
  };

  return (
    <nav ref={nav} className="project-files-path" aria-label={t("projectFiles.path")} title={path}>
      <div className="project-file-crumbs" data-overflow={overflows}>
        <button
          type="button"
          className="project-file-crumb-label project-file-crumb-directory"
          aria-label={t("projectFiles.root")}
          onClick={() => reveal("")}
        >
          /
        </button>
        {collapse ? (
          <>
            {crumb(parts[0], 0)}
            <span className="project-file-crumb" title={parts.slice(1, last).join("/")}>
              <span aria-hidden="true">/</span>
              <span>...</span>
            </span>
            {crumb(parts[last], last)}
          </>
        ) : (
          parts.map((part, index) => crumb(part, index))
        )}
      </div>
      <div className="project-file-crumb-measure" aria-hidden="true">
        <div className="project-file-crumbs" ref={full}>
          <span className="project-file-crumb-label project-file-crumb-directory">/</span>
          {parts.map((part, index) => crumb(part, index, true))}
        </div>
      </div>
    </nav>
  );
};

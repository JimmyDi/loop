import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import "../../i18n/project-files";
import "./LinkedFilePath.css";

export const LinkedFilePath = ({ path, line }: { path: string; line?: number }) => {
  const { t } = useTranslation();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const name = path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
  const label = t("projectFiles.fullPath");
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return (
    <div ref={root} className="linked-file-path">
      {name !== path && (
        <>
          <button
            type="button"
            ref={toggle}
            aria-label={label}
            title={label}
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => setOpen((value) => !value)}
          >
            ...
          </button>
          <span aria-hidden="true">/</span>
          {open && (
            <div id={id} className="linked-file-full-path" dir="ltr">
              {path}
            </div>
          )}
        </>
      )}
      <span className="linked-file-name" title={name}>
        {name}
        {line ? "#L" + line : ""}
      </span>
    </div>
  );
};

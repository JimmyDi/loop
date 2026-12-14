import { useId } from "react";
import { useTranslation } from "react-i18next";

import { artifactTypes } from "../../../shared/artifacts";
import type { ArtifactType } from "../../../shared/artifacts";
import { useComposerMenu } from "../../hooks/useComposerMenu";
import "./ArtifactTypeFilter.css";

const options = ["", ...artifactTypes] as const;

export const ArtifactTypeFilter = ({
  value,
  onChange,
}: {
  value: ArtifactType | "";
  onChange(type: ArtifactType | ""): void;
}) => {
  const { t } = useTranslation();
  const id = useId();
  const menu = useComposerMenu(false, false);
  const label = (type: ArtifactType | "") => t(type ? "artifacts." + type : "artifacts.allTypes");
  return (
    <div
      className="artifact-type-filter"
      ref={menu.root}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          menu.close(false);
      }}
    >
      <button
        type="button"
        className="artifact-type-trigger"
        ref={menu.trigger}
        title={label(value)}
        aria-haspopup="menu"
        aria-expanded={!!menu.page}
        aria-controls={menu.page ? id : undefined}
        onClick={() => (menu.page ? menu.close() : menu.open("main"))}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!menu.page) menu.open("main");
          }
        }}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 4h18l-7 8v7l-4-2v-5z" />
        </svg>
        <span>{label(value)}</span>
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {menu.page && (
        <div
          className="artifact-type-options"
          id={id}
          role="menu"
          aria-label={t("artifacts.type")}
          ref={menu.panel}
          onKeyDown={menu.navigate}
        >
          {options.map((type) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={value === type}
              tabIndex={-1}
              key={type}
              onClick={() => {
                if (value !== type) onChange(type);
                menu.close();
              }}
            >
              {label(type)}
              {type === value && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

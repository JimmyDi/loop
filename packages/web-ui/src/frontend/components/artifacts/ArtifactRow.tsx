import { Fragment, useId } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { artifactHref, artifactType } from "../../../shared/artifacts";
import type { ArtifactGroup, ArtifactRef } from "../../../shared/artifacts";
import { useProjectMenu } from "../../hooks/useProjectMenu";
import { ActionButton } from "../ui/ActionButton";
import { FileTypeIcon } from "../ui/FileTypeIcon";
import "./ArtifactRow.css";

const addIcon = "M21 11a9 9 0 1 0-17.2 3.8L2 20l5.2-1.8A9 9 0 0 0 12 20m6-6v8m-4-4h8";

const sizeLabel = (size: number) => {
  if (size < 1024) return size + " B";
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + " KB";
  return (size / (1024 * 1024)).toFixed(1) + " MB";
};

export const ArtifactRow = ({
  sessionId,
  item,
  checked,
  pending,
  onSelect,
  onAdd,
  onFavorite,
  onReveal,
  onPreview,
  onDelete,
}: {
  sessionId: string;
  item: ArtifactGroup["artifacts"][number];
  checked: boolean;
  pending: boolean;
  onSelect(ref: ArtifactRef): void;
  onAdd(ref: ArtifactRef): void;
  onFavorite(ref: ArtifactRef, saved: boolean): void;
  onReveal(ref: ArtifactRef): void;
  onPreview(ref: ArtifactRef): void;
  onDelete?(ref: ArtifactRef): void;
}) => {
  const { t, i18n } = useTranslation();
  const menu = useProjectMenu(undefined, "side");
  const menuId = useId();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const ref = { sessionId, artifactId: item.id, name: item.name };
  const type = artifactType(item.name);
  const label = t("artifacts.actions", { name: item.name });
  const actions = [
    {
      id: "favorite",
      label: t(item.favoritedAt ? "artifacts.unfavorite" : "artifacts.favorite"),
      icon: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z",
      run: () => onFavorite(ref, !!item.favoritedAt),
    },
    {
      id: "reveal",
      label: t("artifacts.reveal"),
      icon: "M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z",
      run: () => onReveal(ref),
    },
    {
      id: "add",
      label: t("artifacts.add"),
      icon: addIcon,
      run: () => onAdd(ref),
    },
  ];
  if (onDelete)
    actions.push({
      id: "delete",
      label: t("artifacts.delete"),
      icon: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7",
      run: () => onDelete(ref),
    });
  return (
    <div className="artifact-row" data-checked={checked} data-menu-open={menu.open}>
      <div className="artifact-name">
        <input
          type="checkbox"
          className="artifact-select"
          aria-label={t("artifacts.select", { name: item.name })}
          checked={checked}
          onChange={() => onSelect(ref)}
        />
        <FileTypeIcon type={type} />
        <a
          href={artifactHref(ref) + "?preview=1"}
          onClick={(event) => {
            event.preventDefault();
            onPreview(ref);
          }}
          title={item.name}
        >
          {item.name}
        </a>
        <button
          type="button"
          className="artifact-add"
          title={t("artifacts.add")}
          aria-label={t("artifacts.addNamed", { name: item.name })}
          disabled={pending}
          onClick={() => onAdd(ref)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={addIcon} />
          </svg>
        </button>
        {item.favoritedAt && (
          <span aria-label={t("artifacts.favorites")} role="img">
            ★
          </span>
        )}
      </div>
      <span>{t("artifacts." + type)}</span>
      <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleDateString(locale)}</time>
      <span className="artifact-size">{sizeLabel(item.size)}</span>
      <ActionButton
        className="artifact-menu-trigger icon ghost"
        ref={menu.trigger}
        disabled={pending}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? menuId : undefined}
        onClick={() => (menu.open ? menu.close() : menu.setOpen(true))}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            menu.setOpen(true);
          }
        }}
      >
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.5" />
          <circle cx="12" cy="12" r="1.5" />
          <circle cx="19" cy="12" r="1.5" />
        </svg>
      </ActionButton>
      {menu.open &&
        createPortal(
          <div
            className="artifact-menu-panel"
            id={menuId}
            ref={menu.panel}
            style={menu.position}
            role="menu"
            tabIndex={-1}
            aria-label={label}
            onKeyDown={menu.navigate}
            onBlur={(event) => {
              if (
                event.relatedTarget &&
                event.relatedTarget !== menu.trigger.current &&
                !event.currentTarget.contains(event.relatedTarget)
              )
                menu.close(false);
            }}
          >
            {actions.map(({ id, label, icon, run }) => (
              <Fragment key={id}>
                {id === "delete" && <hr />}
                <button
                  className={id === "delete" ? "artifact-menu-delete" : undefined}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={pending}
                  onClick={() => {
                    menu.close();
                    run();
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d={icon} />
                  </svg>
                  {label}
                </button>
              </Fragment>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
};

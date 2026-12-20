import { useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { artifactType } from "../../../shared/artifacts";
import { cardFormat } from "../../../shared/message-files";
import { useProjectMenu } from "../../hooks/useProjectMenu";
import { command } from "../../lib/api";
import { openMessagePath } from "../../lib/open-message-path";
import { FileTypeIcon } from "../ui/FileTypeIcon";
import "./FileCard.css";

type Choices = {
  apps: { name: string; id: string; preferred: boolean; icon?: string }[];
  chooser: boolean;
};

export const FileCard = ({
  sessionId,
  href,
  name,
  path,
}: {
  sessionId: string;
  href: string;
  name: string;
  path: string;
}) => {
  const { t } = useTranslation();
  const menu = useProjectMenu();
  const [choices, setChoices] = useState<Choices>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const endpoint =
    "/sessions/" +
    encodeURIComponent(sessionId) +
    "/files/actions?path=" +
    encodeURIComponent(path);
  const run = async (action: "open" | "choose" | "reveal", id?: string) => {
    if (menu.open) menu.close();
    setBusy(true);
    setFailed(false);
    try {
      await command(endpoint, { action, id });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const toggle = async () => {
    if (menu.open) return menu.close();
    menu.trigger.current?.focus();
    setBusy(true);
    setFailed(false);
    try {
      setChoices(await command<Choices>(endpoint, { action: "list" }));
    } catch {
      setFailed(true);
      setChoices(undefined);
    } finally {
      setBusy(false);
      if (document.activeElement === menu.trigger.current) menu.setOpen(true);
    }
  };
  return (
    <>
      <div className="file-card">
        <a
          className="file-card-title"
          title={path}
          href={href}
          onClick={(event) => {
            event.preventDefault();
            void openMessagePath(sessionId, href);
          }}
        >
          <span>
            <FileTypeIcon type={artifactType(name)} />
          </span>
          <div>
            <strong>{name}</strong>
            <small>{cardFormat(name)}</small>
          </div>
        </a>
        <div className="file-card-actions" aria-busy={busy}>
          <button type="button" disabled={busy} onClick={() => void run("open")}>
            {t("filePreview.launch")}
          </button>
          <button
            type="button"
            ref={menu.trigger}
            aria-disabled={busy}
            aria-haspopup="menu"
            aria-expanded={menu.open}
            title={busy ? t("filePreview.loading") : t("filePreview.openWith")}
            aria-label={t("filePreview.openWith")}
            onClick={() => {
              if (!busy) void toggle();
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="m3 6 5 5 5-5" />
            </svg>
          </button>
        </div>
      </div>
      {failed && (
        <div role="alert" className="file-card-error">
          {t("filePreview.actionError")}
        </div>
      )}
      {menu.open &&
        createPortal(
          <div
            role="menu"
            aria-label={t("filePreview.openWith")}
            className="file-card-menu"
            ref={menu.panel}
            style={menu.position}
            onKeyDown={menu.navigate}
          >
            {!!choices?.apps.length && (
              <div className="file-card-apps">
                {choices.apps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    role="menuitem"
                    onClick={() => void run("open", app.id)}
                  >
                    {app.icon ? (
                      <img alt="" src={"data:image/png;base64," + app.icon} />
                    ) : (
                      <FileTypeIcon type="file" />
                    )}
                    <span>
                      {app.name}
                      {app.preferred && " (" + t("filePreview.preferred") + ")"}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {choices?.chooser && (
              <button type="button" role="menuitem" onClick={() => void run("choose")}>
                {t("filePreview.choose")}
              </button>
            )}
            <button type="button" role="menuitem" onClick={() => void run("reveal")}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11H3zM3 10h18" />
              </svg>
              {t("filePreview.reveal")}
            </button>
            <a role="menuitem" href={href} download={name} onClick={() => menu.close()}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5" />
              </svg>
              {t("filePreview.copy")}
            </a>
          </div>,
          document.body,
        )}
    </>
  );
};

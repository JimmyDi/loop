import { useTranslation } from "react-i18next";

import { useDesktopBrowserView } from "../../hooks/useDesktopBrowserView";
import { ActionButton } from "../ui/ActionButton";
import "./BrowserContentPanel.css";

export const BrowserContentPanel = ({
  id,
  url,
  visible,
  onTitleChange,
  session,
}: {
  id: string;
  url: string;
  visible: boolean;
  session?: string;
  onTitleChange?(title: string): void;
}) => {
  const { t } = useTranslation();
  const browser = useDesktopBrowserView(id, url, visible, onTitleChange, session);
  const { progress: value } = browser;
  const complete = value === "complete";
  const progress = complete ? 100 : value;
  const loading = progress !== undefined;
  return (
    <div className="browser-content-panel">
      <div className="browser-toolbar" role="group" aria-label={t("browser.navigation")}>
        <ActionButton
          className="ghost"
          title={t("browser.back")}
          aria-label={t("browser.back")}
          onClick={() => browser.action({ action: "back" })}
        >
          ←
        </ActionButton>
        <ActionButton
          className="ghost"
          title={t("browser.forward")}
          aria-label={t("browser.forward")}
          onClick={() => browser.action({ action: "forward" })}
        >
          →
        </ActionButton>
        <ActionButton
          className="ghost"
          title={t("browser.reload")}
          aria-label={t("browser.reload")}
          onClick={() => browser.action({ action: "reload" })}
        >
          ↻
        </ActionButton>
        <div className="browser-address" title={browser.address} aria-busy={loading && !complete}>
          {loading && (
            <span
              className="browser-load"
              data-complete={complete}
              role="progressbar"
              aria-label={t("loading")}
              aria-valuenow={progress ?? undefined}
              style={progress == null ? undefined : { width: Math.max(3, progress) + "%" }}
            />
          )}
          <span className="browser-url">{browser.address}</span>
        </div>
        <ActionButton
          className="ghost"
          title={t("browser.external")}
          aria-label={t("browser.external")}
          onClick={() => browser.action({ action: "openExternal", url: browser.address })}
        >
          ↗
        </ActionButton>
      </div>
      {browser.error && (
        <div className="browser-error" role="alert">
          {t("browser.error")} <ActionButton onClick={browser.retry}>{t("retry")}</ActionButton>
        </div>
      )}
      <div className="browser-surface" ref={browser.surface} />
    </div>
  );
};

import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import type { HeadlessBrowserSession } from "../../../shared/browser-settings";
import { useBrowserSettings } from "../../hooks/useBrowserSettings";
import { useWorkspace } from "../../state/workspace-store";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import { BrowserControl } from "./BrowserControl";
import { BrowserHistory } from "./BrowserHistory";
import { BrowserSessionsGrid } from "./BrowserSessionsGrid";
import { SettingsSelect } from "./SettingsSelect";
import "./BrowserSettings.css";

export const BrowserSettings = ({ onOpen }: { onOpen(): void }) => {
  const { t } = useTranslation();
  const id = useId();
  const [controlling, setControlling] = useState<string>();
  const [sandboxUrl, setSandboxUrl] = useState<string>();
  const [sandboxToken, setSandboxToken] = useState("");
  const { snapshot, setSnapshot, now, busy, error, notice, update } = useBrowserSettings();

  const close = (session: HeadlessBrowserSession, logout: boolean) => {
    const active = ["starting", "running", "approval", "takeover"].includes(session.status);
    if (
      (active || logout) &&
      !window.confirm(t(logout ? "browserLogoutConfirm" : "browserCloseConfirm"))
    )
      return;
    setSnapshot((value) => {
      if (!value) return value;
      const sessions = value.sessions.map((item) =>
        item.id === session.id
          ? { ...item, status: logout ? ("logout" as const) : ("closing" as const) }
          : item,
      );
      return { ...value, sessions };
    });
    void update({ id: session.id, logout }, "DELETE");
  };

  if (controlling)
    return <BrowserControl id={controlling} onDone={() => setControlling(undefined)} />;
  const settings = snapshot?.settings;
  return (
    <div className="browser-settings">
      <h3 className="settings-section-title">{t("browser")}</h3>
      <ErrorNotice error={error} />
      {settings && (
        <div className="browser-settings-preferences" role="group" aria-label={t("browser")}>
          <div className="browser-settings-row">
            <div className="browser-settings-description">
              <span>{t("browserDefaultMode")}</span>
              <small id={id + "-mode"}>
                {t("browserSettingsHint")}{" "}
                {t(settings.mode === "sandbox" ? "browserSandboxHint" : "browserChromiumHint")}
              </small>
            </div>
            <SettingsSelect
              label={t("browserDefaultMode")}
              descriptionId={id + "-mode"}
              value={settings.mode}
              disabled={busy}
              options={[
                { value: "webview", name: t("browserWebView") },
                { value: "headless", name: t("browserChromium") },
                { value: "sandbox", name: t("browserSandbox") },
              ]}
              onChange={(mode) => {
                if (
                  (mode === "webview" || mode === "headless" || mode === "sandbox") &&
                  mode !== settings.mode
                )
                  void update({ ...settings, mode }, "PUT");
              }}
            />
          </div>
          {settings.mode === "sandbox" && (
            <form
              className="browser-settings-sandbox"
              onSubmit={(event) => {
                event.preventDefault();
                const nextUrl = (sandboxUrl ?? settings.sandbox?.url ?? "").trim();
                void update(
                  {
                    ...settings,
                    sandbox: {
                      url: nextUrl,
                      ...(sandboxToken.trim() ? { token: sandboxToken.trim() } : {}),
                    },
                  },
                  "PUT",
                ).then(() => setSandboxToken(""));
              }}
            >
              <label className="browser-settings-field">
                <span>{t("sandboxUrl")}</span>
                <input
                  type="url"
                  placeholder={t("sandboxUrlPlaceholder")}
                  value={sandboxUrl ?? settings.sandbox?.url ?? ""}
                  disabled={busy}
                  onChange={(event) => setSandboxUrl(event.target.value)}
                />
              </label>
              <label className="browser-settings-field">
                <span>{t("sandboxToken")}</span>
                <input
                  type="password"
                  autoComplete="off"
                  placeholder={t(
                    settings.sandbox?.hasToken ? "sandboxTokenSaved" : "sandboxTokenPlaceholder",
                  )}
                  value={sandboxToken}
                  disabled={busy}
                  onChange={(event) => setSandboxToken(event.target.value)}
                />
              </label>
              <div className="browser-settings-sandbox-actions">
                <ActionButton type="submit" disabled={busy}>
                  {t("sandboxSave")}
                </ActionButton>
              </div>
            </form>
          )}
          <div className="browser-settings-row browser-settings-switch-row">
            <div className="browser-settings-description">
              <span id={id + "-switch"}>{t("browserAutoSwitch")}</span>
              <small id={id + "-switch-hint"}>{t("browserAutoSwitchHint")}</small>
            </div>
            <button
              type="button"
              className="plugin-switch"
              role="switch"
              aria-checked={settings.autoSwitch}
              aria-labelledby={id + "-switch"}
              aria-describedby={id + "-switch-hint"}
              disabled={busy}
              onClick={() => void update({ ...settings, autoSwitch: !settings.autoSwitch }, "PUT")}
            >
              <span />
            </button>
          </div>
        </div>
      )}
      <section className="browser-settings-section" aria-labelledby={id + "-sessions"}>
        <h4 id={id + "-sessions"}>{t("browserSessions")}</h4>
        {notice && (
          <p role="status">{t(notice === "closed" ? "browserClosed" : "browserLoggedOut")}</p>
        )}
        {snapshot ? (
          <BrowserSessionsGrid
            labelId={id + "-sessions"}
            sessions={snapshot.sessions}
            now={now}
            busy={busy}
            openMessage={({ id, workspaceId, promptMessageIndex }) => {
              useWorkspace.getState().open({ id, workspaceId }, promptMessageIndex);
              onOpen();
            }}
            takeControl={({ id }) => setControlling(id)}
            close={close}
          />
        ) : (
          !error && <p>{t("loading")}</p>
        )}
      </section>
      <BrowserHistory onOpen={onOpen} />
    </div>
  );
};

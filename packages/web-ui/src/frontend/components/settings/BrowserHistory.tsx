import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  clearBrowserHistory,
  findBrowserHistory,
  removeBrowserPage,
} from "../../lib/browser-history";
import { browserUrl } from "../../lib/desktop-browser";
import { showLinkedTab } from "../../state/panel-tabs-store";
import { useWorkspace } from "../../state/workspace-store";
import { ActionButton } from "../ui/ActionButton";
import "../../i18n/browser-history";
import "./BrowserHistory.css";

export const BrowserHistory = ({ onOpen }: { onOpen(): void }) => {
  const { t } = useTranslation();
  const id = useId();
  const active = useWorkspace((state) => state.active);
  const [query, setQuery] = useState("");
  const [hours, setHours] = useState("1");
  const [pages, setPages] = useState(() => findBrowserHistory(""));
  const [failed, setFailed] = useState(false);
  const refresh = (success: boolean) => {
    setFailed(!success);
    setPages(findBrowserHistory(query));
  };
  const reopen = (value: string, title: string) => {
    const url = browserUrl(value);
    if (!active || !url) return;
    showLinkedTab(active.id, {
      id: crypto.randomUUID(),
      title,
      content: { kind: "browser", url: url.href },
    });
    useWorkspace.getState().open(active);
    onOpen();
  };
  const periods = [
    ["1", t("browser.lastHour")],
    ["24", t("browser.lastDay")],
    ["168", t("browser.lastWeek")],
    ["672", t("browser.lastMonth")],
    ["0", t("browser.allTime")],
  ];
  return (
    <section className="browser-settings-section browser-history" aria-labelledby={id}>
      <h4 id={id}>{t("browser.history")}</h4>
      <small>{t("browser.historyHint")}</small>
      <div className="browser-history-actions">
        <input
          type="search"
          placeholder={t("browser.searchHistory")}
          aria-label={t("browser.searchHistory")}
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setPages(findBrowserHistory(event.currentTarget.value));
          }}
        />
        <select
          aria-label={t("browser.timeRange")}
          value={hours}
          onChange={(event) => setHours(event.currentTarget.value)}
        >
          {periods.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <ActionButton
          onClick={() => {
            const range = periods.find(([value]) => value === hours)?.[1];
            if (window.confirm(t("browser.confirmHistory", { range }))) {
              refresh(
                clearBrowserHistory(hours === "0" ? 0 : Date.now() - Number(hours) * 3_600_000),
              );
            }
          }}
        >
          {t("browser.clearHistory")}
        </ActionButton>
      </div>
      {failed && <p role="alert">{t("browser.historyError")}</p>}
      {!pages.length ? (
        <small>{t(query ? "browser.noMatches" : "browser.emptyHistory")}</small>
      ) : (
        <ul>
          {pages.map(({ url, title, visited }) => (
            <li key={url}>
              <ActionButton
                className="ghost browser-history-open"
                title={url}
                disabled={!active}
                onClick={() => reopen(url, title)}
              >
                <span>{title}</span>
                <small>{url}</small>
              </ActionButton>
              <small>{new Date(visited).toLocaleString()}</small>
              <ActionButton
                className="icon ghost"
                aria-label={t("browser.removeHistory", { title })}
                onClick={() => refresh(removeBrowserPage(url))}
              >
                ×
              </ActionButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

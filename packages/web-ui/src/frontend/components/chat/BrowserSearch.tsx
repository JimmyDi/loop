import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { findBrowserHistory } from "../../lib/browser-history";
import { panelSearchTarget } from "../../lib/panel-search";
import "../../i18n/browser-search";
import "./BrowserSearch.css";

type Option = { text: string; detail?: string; icon: string; open(): void };

const clock = "M12 5v7l4 2 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0";
const globe = "M3 12h18 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M16 12a4 9 0 1 1-8 0 4 9 0 1 1 8 0";
const file = "M5 3h9l5 5v13H5z M14 3v6h5";

export const BrowserSearch = ({
  address,
  visible,
  busy,
  children,
  onNavigate,
  launcher,
}: {
  address?: string;
  visible: boolean;
  busy?: boolean;
  children?: ReactNode;
  onNavigate(url: URL): void;
  launcher?: {
    history: boolean;
    filter(term: string): void;
    paths: string[];
    open(path: string): void;
  };
}) => {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string>();
  const [focused, setFocused] = useState(false);
  const [edited, setEdited] = useState(false);
  const [selected, setSelected] = useState(0);
  const term = draft?.trim() ?? "";
  const expanded = visible && focused && edited && !!term;
  const target = expanded ? panelSearchTarget(term) : undefined;
  const label = t(launcher ? "panelSearch" : "browser.address");
  const change = (text: string) => {
    setDraft(text);
    setEdited(true);
    setSelected(0);
    launcher?.filter(text.trim().toLowerCase());
  };
  const reset = () => {
    if (launcher) change("");
    else input.current?.blur();
  };
  useEffect(() => {
    if (visible && !address) input.current?.focus({ preventScroll: true });
    if (!visible) input.current?.blur();
  }, [visible, address]);

  const options: Option[] = [];
  if (target) {
    const navigate = (url: URL) => {
      reset();
      onNavigate(url);
    };
    const action = {
      text:
        target.kind === "address"
          ? t("panelSearchOpen", { url: target.url.href })
          : t("panelSearchGoogle", { query: term }),
      icon: globe,
      open: () => navigate(target.url),
    };
    if (target.kind === "address") options.push(action);
    if (!launcher || launcher.history) {
      const matches = findBrowserHistory(term).filter((page) => page.url !== target.url.href);
      for (const page of matches.slice(0, 5)) {
        options.push({
          text: page.title,
          detail: page.url,
          icon: clock,
          open: () => navigate(new URL(page.url)),
        });
      }
    }
    if (target.kind === "google") options.push(action);
    if (launcher) {
      for (const path of launcher.paths)
        options.push({ text: path, icon: file, open: () => launcher.open(path) });
    }
  }
  const active = selected < options.length ? selected : 0;
  return (
    <>
      <div className={launcher ? "panel-search-field" : "browser-address"} aria-busy={busy}>
        {children}
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-label={label}
          placeholder={label}
          aria-autocomplete="list"
          aria-expanded={!!target}
          aria-controls={target ? id : undefined}
          aria-activedescendant={target ? id + active : undefined}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={draft ?? address ?? ""}
          onFocus={(event) => {
            setFocused(true);
            if (!launcher) {
              setDraft(address);
              event.currentTarget.select();
            }
          }}
          onBlur={() => {
            setFocused(false);
            if (!launcher) {
              setEdited(false);
              setDraft(undefined);
              setSelected(0);
            }
          }}
          onChange={(event) => change(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Escape") reset();
            else if (event.key === "Enter") {
              if (!launcher && !edited) reset();
              else options[active]?.open();
            } else if (target && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              const count = options.length;
              const next = (active + (event.key === "ArrowDown" ? 1 : -1) + count) % count;
              setSelected(next);
              document.getElementById(id + next)?.scrollIntoView({ block: "nearest" });
            } else return;
            event.preventDefault();
            event.stopPropagation();
          }}
        />
      </div>
      {expanded &&
        (target ? (
          <div className="panel-search-results" role="listbox" id={id} aria-label={label}>
            {options.map(({ text, detail, icon, open }, index) => (
              <div
                key={index}
                id={id + index}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={open}
              >
                <svg
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  fill="none"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d={icon} />
                </svg>
                <span title={detail ?? text}>
                  {text}
                  {detail && <small>{detail}</small>}
                </span>
                {index === active && <span aria-hidden="true">↵</span>}
              </div>
            ))}
          </div>
        ) : (
          <div className="panel-search-results" role="alert">
            {t("panelSearchInvalid")}
          </div>
        ))}
    </>
  );
};

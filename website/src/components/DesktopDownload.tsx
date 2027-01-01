import { useEffect, useId, useRef, useState } from "react";

import { siteAction } from "../analytics";
import { desktopReleasesUrl } from "../desktop-releases-url";
import { useLanguage } from "../i18n/useLanguage";
import styles from "./DesktopDownload.module.css";

export const DesktopDownload = () => {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [open, setOpen] = useState(false);
  const [windows, setWindows] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const downloads =
    typeof __DESKTOP_DOWNLOADS__ === "undefined" ? undefined : __DESKTOP_DOWNLOADS__;
  const releasesLabel = zh ? "GitHub 发行版" : "GitHub releases";

  useEffect(() => {
    setWindows(/Windows/i.test(navigator.userAgent));
  }, []);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  const macRequirement = zh ? "需要 macOS 14 或更高版本" : "Requires macOS 14 or later";
  const macOptions = [
    { target: "darwin-aarch64", title: "macOS (Apple silicon)", requirement: macRequirement },
    { target: "darwin-x86_64", title: "macOS (Intel)", requirement: macRequirement },
  ] as const;
  const windowsOption = {
    target: "windows-x86_64",
    title: "Windows (64-bit)",
    requirement: zh
      ? "支持 Windows 10 / 11 · Intel / AMD x64"
      : "Windows 10 / 11 · Intel / AMD x64",
  } as const;
  const options = windows ? [windowsOption, ...macOptions] : [...macOptions, windowsOption];

  return (
    <div
      className={styles.download}
      ref={host}
      data-pointer-clear
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={styles.control}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          if (!open) siteAction("menu");
          setOpen(!open);
        }}
      >
        <span className={styles.primary}>
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
          </svg>
          {zh ? "下载" : "Download for"} {windows ? "Windows" : "macOS"}
        </span>
        <span className={styles.chevron}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      {open && (
        <div id={menuId} className={styles.options}>
          {downloads?.version && <div className={styles.version}>v{downloads.version}</div>}
          {options.map(({ target, title, requirement }) => {
            const installer = downloads?.installers[target];
            const direct = installer && installer.version === downloads?.version;
            return (
              <div
                key={target}
                role="group"
                aria-labelledby={menuId + target}
                className={styles.option}
              >
                <span id={menuId + target}>{title}</span>
                <small>{requirement}</small>
                <a
                  className={styles.source}
                  href={direct ? installer.url : desktopReleasesUrl}
                  onClick={() =>
                    siteAction(
                      target === "darwin-aarch64"
                        ? "mac_arm"
                        : target === "darwin-x86_64"
                          ? "mac_intel"
                          : "win_x64",
                      direct ? "installer" : "releases",
                    )
                  }
                  aria-label={
                    (direct ? "GitHub " + installer.version : releasesLabel) + " · " + title
                  }
                  title={direct ? undefined : releasesLabel}
                >
                  GitHub
                </a>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

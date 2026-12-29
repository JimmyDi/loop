import { lazy, Suspense, useDeferredValue, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import { useSidebarWidth } from "../../hooks/useSidebarWidth";
import { useMobileDrawer } from "../../hooks/useMobileDrawer";
import { useDockBadge } from "../../hooks/useDockBadge";
import { useListEvents } from "../../hooks/useListEvents";
import { useVisualViewport } from "../../hooks/useVisualViewport";
import { useWorkspace } from "../../state/workspace-store";
import { ChatWorkspace } from "../chat/ChatWorkspace";
import { Sidebar } from "./Sidebar";
import { SidebarMenu } from "./SidebarMenu";
import { NavigationBar } from "./NavigationBar";
import { useSettings } from "../../state/settings-store";
import { PwaStatus } from "../pwa/PwaStatus";
import "./AppShell.css";

const KnowledgePage = lazy(() =>
  import("../knowledge/KnowledgePage").then((module) => ({ default: module.KnowledgePage })),
);

const AutomationPage = lazy(() =>
  import("../automation/AutomationPage").then((module) => ({ default: module.AutomationPage })),
);

const ArtifactsPage = lazy(() =>
  import("../artifacts/ArtifactsPage").then((module) => ({ default: module.ArtifactsPage })),
);

const SettingsPanel = lazy(() =>
  import("../settings/SettingsPanel").then((module) => ({ default: module.SettingsPanel })),
);

export const AppShell = () => {
  const { t } = useTranslation();
  const { active, automation, knowledgeOpen, artifactsOpen, sidebar, toggleSidebar } =
    useWorkspace();
  const resize = useSidebarWidth();
  const settings = useSettings();
  // Keep the mounted boundary visible while the first dialog render suspends.
  const readySection = useDeferredValue(settings.section);

  const drawer = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const viewport = useVisualViewport();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  useEffect(() => {
    const toggle = () => setSidebarCollapsed((value) => !value);
    window.addEventListener("loop:toggle-desktop-sidebar", toggle);
    return () => window.removeEventListener("loop:toggle-desktop-sidebar", toggle);
  }, []);

  const open = sidebar && !settings.section;
  const mobile = useMobileDrawer(drawer, open, toggleSidebar, content);
  const collapsed = !mobile && sidebarCollapsed;
  const onSettings = () => settings.open();
  const closeSettings = () => {
    // A folder click on a wide screen can leave a pending drawer open behind Settings.
    if (mobile && sidebar) toggleSidebar(false);
    settings.close();
  };
  const settingsWasOpen = useRef(false);
  useEffect(() => {
    // Narrowing the window unmounts the desktop trigger saved by the dialog.
    if (
      settingsWasOpen.current &&
      !settings.section &&
      mobile &&
      !open &&
      document.activeElement === document.body
    ) {
      content.current
        ?.querySelector<HTMLButtonElement>(".session-folder")
        ?.focus({ preventScroll: true });
    }
    settingsWasOpen.current = !!settings.section;
  }, [settings.section, mobile, open]);
  useListEvents();
  useDockBadge();

  return (
    <div
      className="app-shell"
      ref={viewport}
      data-sidebar={open}
      data-sidebar-collapsed={collapsed}
      style={{ "--sidebar-width": resize.width + "px" } as CSSProperties}
    >
      <button
        type="button"
        className="web-sidebar-toggle"
        aria-expanded={!sidebarCollapsed}
        aria-label={t(sidebarCollapsed ? "openSidebar" : "closeSidebar")}
        title={t(sidebarCollapsed ? "openSidebar" : "closeSidebar")}
        onClick={() => setSidebarCollapsed((value) => !value)}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="M9 4v16" />
        </svg>
      </button>
      {!mobile && (
        <NavigationBar
          collapsed={sidebarCollapsed}
          settingsOpen={!!settings.section}
          onSettings={onSettings}
        />
      )}
      <div className="app-shell-workspace">
        <div className="app-shell-home">
          <div className="sidebar-container" ref={drawer}>
            <div className="sidebar-content" inert={collapsed}>
              <Sidebar
                footer={
                  mobile && (
                    <SidebarMenu
                      onOpenSettings={onSettings}
                      closeDrawer={() => toggleSidebar(false)}
                    />
                  )
                }
              />
            </div>
          </div>
          {mobile && open && (
            <button
              type="button"
              className="sidebar-scrim"
              tabIndex={-1}
              aria-label={t("closeSidebar")}
              onClick={() => toggleSidebar(false)}
            />
          )}
          <div
            className="sidebar-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label={t("resize")}
            aria-valuenow={resize.width}
            aria-valuemin={240}
            aria-valuemax={420}
            tabIndex={0}
            onPointerDown={resize.onPointerDown}
            onPointerMove={resize.onPointerMove}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                resize.setWidth(resize.width + (event.key === "ArrowRight" ? 10 : -10));
              }
            }}
          />
          <div className="app-shell-content" ref={content}>
            <PwaStatus />
            {knowledgeOpen ? (
              <Suspense fallback={<p role="status">{t("loading")}</p>}>
                <KnowledgePage />
              </Suspense>
            ) : artifactsOpen ? (
              <Suspense fallback={<p role="status">{t("loading")}</p>}>
                <ArtifactsPage />
              </Suspense>
            ) : automation ? (
              <Suspense fallback={<p role="status">{t("loading")}</p>}>
                <AutomationPage />
              </Suspense>
            ) : (
              <ChatWorkspace id={active?.id} />
            )}
          </div>
        </div>
        {settings.section && !readySection && (
          <div className="sr-only" role="status">
            {t("loading")}
          </div>
        )}
        <Suspense fallback={null}>
          {settings.section && readySection && (
            <SettingsPanel initialSection={readySection} onClose={closeSettings} />
          )}
        </Suspense>
      </div>
    </div>
  );
};

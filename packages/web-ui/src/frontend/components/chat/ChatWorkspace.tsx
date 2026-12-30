import { type CSSProperties, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";

import { useChatWorkspaceSession } from "../../hooks/useChatWorkspaceSession";
import { useSessionArtifacts } from "../../hooks/useSessionArtifacts";
import { SessionHeader } from "../layout/SessionHeader";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import { IconActionButton } from "../ui/IconActionButton";
import { LoopIcon } from "../ui/LoopIcon";
import { MessageTimeline } from "./MessageTimeline";
import { SessionStatus } from "./SessionStatus";
import { MapPanelContext } from "../../lib/map-panel-context";
import { PlanPanelContext } from "../../lib/plan-panel-context";
import { usePanelTabs } from "../../hooks/usePanelTabs";
import { PlanIcon } from "./PlanIcon";
import { ChatBrowserControls, ChatWorkspacePanel } from "../../lib/lazy-chat-workspace";
import { PanelResizer, PanelTabs } from "../../lib/lazy-panel-components";
import {
  SessionApprovals,
  UserInputCard,
  PlanReviewCard,
} from "../../lib/lazy-session-interactions";
import { ChatComposer } from "../../lib/lazy-composer";
import { artifactIcon } from "../../lib/artifact-icon";
import { browserLink, hasDesktopBrowser } from "../../lib/desktop-browser";
import { useChatPanelLauncher } from "../../hooks/useChatPanelLauncher";
import { useDesktopBrowserTabs } from "../../hooks/useDesktopBrowserTabs";
import "./WorkspacePanelLayout.css";
import "./ChatWorkspace.css";

export const ChatWorkspace = ({ id }: { id?: string }) => {
  const { t } = useTranslation();
  const [panelRatio, setPanelRatio] = useState(0.5);
  const [resizing, setResizing] = useState(false);
  const { snapshot, connected, error, retry } = useChatWorkspaceSession(id);
  const sessionId = id ?? snapshot?.sessionId;
  const panel = usePanelTabs(sessionId ?? "new");
  const artifacts = useSessionArtifacts(snapshot?.sessionId, panel);
  const browserId = hasDesktopBrowser() ? sessionId : undefined;
  useDesktopBrowserTabs(sessionId, panel);
  const launcher = useChatPanelLauncher(panel, snapshot?.workspaceId);
  const openPanel = (kind: "sandbox-desktop" | "session-artifacts", title: string) =>
    panel.add({ id: kind, title, content: { kind } });
  const empty =
    !snapshot?.state.messages.length && !snapshot?.state.draft && snapshot?.operation !== "prompt";
  return (
    <PlanPanelContext
      value={(id) => {
        if (!snapshot?.state.planning?.plans.some((plan) => plan.id === id)) return;
        panel.add({ id, title: "Plan", content: { kind: "plan", planId: id } });
      }}
    >
      <div
        className="chat-panel-workspace"
        data-panel={panel.open}
        data-full={panel.open && launcher.view?.full}
        data-resizing={resizing}
        style={{ "--panel-ratio": panelRatio * 100 + "%" } as CSSProperties}
      >
        <SessionHeader
          snapshot={snapshot}
          trailing={
            browserId || artifacts?.length ? (
              <>
                {browserId && (
                  <Suspense fallback={null}>
                    <ChatBrowserControls
                      key={browserId}
                      sessionId={browserId}
                      onOpenDesktop={() => openPanel("sandbox-desktop", t("sandboxDesktop"))}
                    />
                  </Suspense>
                )}
                {!!artifacts?.length && (
                  <IconActionButton
                    label={t("artifacts.openSession")}
                    icon={artifactIcon}
                    tooltipPlacement="bottom"
                    onClick={() => openPanel("session-artifacts", t("artifacts.title"))}
                  />
                )}
              </>
            ) : undefined
          }
          panel={launcher.showToggle ? { open: panel.open, toggle: launcher.toggle } : undefined}
          tabs={
            <Suspense fallback={null}>
              <PanelTabs
                key={sessionId}
                tabs={panel.tabs}
                active={panel.active}
                select={panel.select}
                closeTabs={panel.closeTabs}
                onNew={launcher.openLauncher}
                view={launcher.view}
                renderIcon={(content) => (content.kind === "plan" ? <PlanIcon /> : null)}
              />
            </Suspense>
          }
        />
        <div className="chat-plan-layout" data-panel={panel.open} data-resizing={resizing}>
          {panel.open && !launcher.view?.full && (
            <Suspense fallback={null}>
              <PanelResizer ratio={panelRatio} change={setPanelRatio} dragging={setResizing} />
            </Suspense>
          )}
          <main
            className="chat-workspace"
            inert={panel.open && launcher.view?.full}
            onClick={(event) => {
              const url = browserLink(event);
              if (url)
                panel.add({
                  id:
                    panel.tabs.find(
                      (tab) => tab.content.kind === "browser" && tab.content.url === url.href,
                    )?.id ?? crypto.randomUUID(),
                  title: url.host,
                  content: { kind: "browser", url: url.href },
                });
            }}
          >
            {error && (
              <div className="workspace-error">
                <ErrorNotice error={error} />
                <ActionButton onClick={() => void retry()}>{t("retry")}</ActionButton>
              </div>
            )}
            {!snapshot && !error && (
              <div className="workspace-loading" role="status" aria-label={t("loading")}>
                <span className="workspace-loading-spinner" aria-hidden="true" />
              </div>
            )}
            {snapshot && (
              <div className="chat-workspace-body" data-empty={empty} data-connected={connected}>
                {empty ? (
                  <div className="chat-welcome">
                    <LoopIcon size={64} />
                    <h1>Loop everything</h1>
                  </div>
                ) : (
                  <MapPanelContext value={panel.add}>
                    <MessageTimeline snapshot={snapshot} connected={connected} />
                  </MapPanelContext>
                )}
                <div className="chat-workspace-input">
                  <SessionStatus snapshot={snapshot} connected={connected} />
                  {!!snapshot.state.pendingApprovals?.length && (
                    <Suspense fallback={null}>
                      <SessionApprovals snapshot={snapshot} connected={connected} />
                    </Suspense>
                  )}
                  {snapshot.state.pendingUserInputs?.[0] && (
                    <Suspense fallback={null}>
                      <UserInputCard
                        key={snapshot.state.pendingUserInputs[0].requestId}
                        request={snapshot.state.pendingUserInputs[0]}
                        connected={connected}
                      />
                    </Suspense>
                  )}
                  {snapshot.state.planning?.plans.at(-1)?.status === "ready" && (
                    <Suspense fallback={null}>
                      <PlanReviewCard
                        key={snapshot.sessionId + snapshot.state.planning.plans.at(-1)!.id}
                        snapshot={snapshot}
                        connected={connected}
                      />
                    </Suspense>
                  )}
                  <Suspense fallback={null}>
                    <ChatComposer
                      key={snapshot.sessionId}
                      snapshot={snapshot}
                      connected={connected}
                    />
                  </Suspense>
                </div>
              </div>
            )}
          </main>
          {!!panel.tabs.length && (
            <Suspense fallback={null}>
              <ChatWorkspacePanel
                panel={panel}
                open={panel.open}
                sessionId={sessionId}
                running={snapshot?.operation === "prompt" || !!snapshot?.state.isRunning}
                plans={snapshot?.state.planning?.plans}
                artifacts={artifacts}
              />
            </Suspense>
          )}
        </div>
      </div>
    </PlanPanelContext>
  );
};

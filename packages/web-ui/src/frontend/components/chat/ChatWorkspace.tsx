import { type CSSProperties, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";

import { useChatWorkspaceSession } from "../../hooks/useChatWorkspaceSession";
import { SessionHeader } from "../layout/SessionHeader";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import { LoopIcon } from "../ui/LoopIcon";
import { ChatBrowserControls } from "./ChatBrowserControls";
import { MessageTimeline } from "./MessageTimeline";
import { SessionStatus } from "./SessionStatus";
import { MapPanelContext } from "../../lib/map-panel-context";
import { PlanPanelContext } from "../../lib/plan-panel-context";
import { usePanelTabs } from "../../hooks/usePanelTabs";
import { PlanIcon } from "./PlanIcon";
import {
  BrowserContentPanel,
  MapContentPanel,
  WorkspacePanel,
  PanelResizer,
  PanelTabs,
} from "../../lib/lazy-panel-components";
import {
  SessionApprovals,
  UserInputCard,
  PlanReviewCard,
} from "../../lib/lazy-session-interactions";
import { ChatComposer } from "../../lib/lazy-composer";
import { PlanContentPanel } from "../../lib/lazy-plan-content";
import { browserLink, hasDesktopBrowser } from "../../lib/desktop-browser";
import { useDesktopBrowserTabs } from "../../hooks/useDesktopBrowserTabs";
import type { WorkspaceTabContent } from "../../lib/workspace-tab-content";
import "./WorkspacePanelLayout.css";
import "./ChatWorkspace.css";

export const ChatWorkspace = ({ id }: { id?: string }) => {
  const { t } = useTranslation();
  const [panelRatio, setPanelRatio] = useState(0.5);
  const [resizing, setResizing] = useState(false);
  const { snapshot, connected, error, retry } = useChatWorkspaceSession(id);
  const sessionId = id ?? snapshot?.sessionId;
  const panel = usePanelTabs(sessionId ?? "new");
  const browserId = hasDesktopBrowser() ? sessionId : undefined;
  useDesktopBrowserTabs(sessionId, panel);
  const panelOpen = panel.open && panel.tabs.length > 0;
  const empty =
    snapshot &&
    !snapshot.state.messages.length &&
    !snapshot.state.draft &&
    snapshot.operation !== "prompt";

  return (
    <PlanPanelContext
      value={(id) => {
        const plan = snapshot?.state.planning?.plans.find((plan) => plan.id === id);
        if (plan)
          panel.add({
            id,
            title: "Plan",
            content: { kind: "plan", planId: id },
          });
      }}
    >
      <div
        className="chat-panel-workspace"
        data-panel={panelOpen}
        data-resizing={resizing}
        style={{ "--panel-ratio": panelRatio * 100 + "%" } as CSSProperties}
      >
        <SessionHeader
          snapshot={snapshot}
          trailing={browserId && <ChatBrowserControls key={browserId} sessionId={browserId} />}
          panel={panel.tabs.length ? { ...panel, open: panelOpen } : undefined}
          tabs={
            !!panel.tabs.length && (
              <Suspense fallback={null}>
                <PanelTabs
                  tabs={panel.tabs}
                  active={panel.active}
                  select={panel.select}
                  close={panel.close}
                  renderIcon={(content: WorkspaceTabContent) =>
                    content.kind === "plan" ? <PlanIcon /> : null
                  }
                />
              </Suspense>
            )
          }
        />
        <div className="chat-plan-layout" data-panel={panelOpen} data-resizing={resizing}>
          {panelOpen && (
            <Suspense fallback={null}>
              <PanelResizer ratio={panelRatio} change={setPanelRatio} dragging={setResizing} />
            </Suspense>
          )}
          <main
            className="chat-workspace"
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
              <div className="chat-workspace-body" data-empty={empty}>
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
          <div className="workspace-panel-slot" inert={!panelOpen} aria-hidden={!panelOpen}>
            {!!panel.tabs.length && (
              <Suspense fallback={null}>
                <WorkspacePanel
                  tabs={panel.tabs}
                  active={panel.active}
                  renderContent={(content, tabId) => {
                    if (content.kind === "browser")
                      return (
                        <BrowserContentPanel
                          id={tabId}
                          session={sessionId}
                          url={content.url}
                          visible={panelOpen && panel.active === tabId}
                          onTitleChange={(title) => panel.rename(tabId, title)}
                        />
                      );
                    if (content.kind === "map") return <MapContentPanel map={content.map} />;
                    if (content.kind !== "plan") return null;
                    const plan = snapshot?.state.planning?.plans.find(
                      (plan) => plan.id === content.planId,
                    );
                    return plan ? <PlanContentPanel plan={plan} /> : null;
                  }}
                />
              </Suspense>
            )}
          </div>
        </div>
      </div>
    </PlanPanelContext>
  );
};

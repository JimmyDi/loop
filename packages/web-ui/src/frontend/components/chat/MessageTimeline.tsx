import { Suspense, useCallback, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import type { SessionSnapshot } from "../../../shared/protocol";
import { useAutoScroll } from "../../hooks/useAutoScroll";
import { usePrompt } from "../../hooks/usePrompt";
import { OpenUiActionContext } from "../../lib/openui-actions";
import { ErrorNotice } from "../ui/ErrorNotice";
import { useReadReceipt } from "../../hooks/useReadReceipt";
import { useTimelineHistory } from "../../hooks/useTimelineHistory";
import { HistoryMediaContext } from "../../lib/history-media-context";
import { MessageImageContext } from "../../lib/message-image-context";
import { ModelRetryStatus } from "./ModelRetryStatus";
import { LoopingIndicator } from "./LoopingIndicator";
import { JumpToLatestButton } from "./JumpToLatestButton";
import { CompactionStatus } from "./CompactionStatus";
import { useTimelineProjection } from "../../hooks/useTimelineProjection";
import { TimelineDisclosures } from "../../lib/timeline-disclosures";
import { MessageNavigation } from "../../lib/lazy-chat-workspace";
import { useTimelineWindow } from "../../hooks/useTimelineWindow";
import { useWorkspaceMessageJump } from "../../hooks/useWorkspaceMessageJump";
import { TimelineMessages } from "./TimelineMessages";
import "./MessageTimeline.css";

export const MessageTimeline = ({
  snapshot: live,
  connected,
}: {
  snapshot: SessionSnapshot;
  connected: boolean;
}) => {
  const { t } = useTranslation();
  const prompt = usePrompt(live);
  const sendOpenUiAction: NonNullable<React.ContextType<typeof OpenUiActionContext>> = async ({
    text,
    form,
  }) => {
    if (
      !connected ||
      live.operation !== "idle" ||
      live.state.hasPendingSave ||
      live.state.pendingApprovals?.length ||
      live.state.pendingUserInputs?.length ||
      live.state.queue?.length ||
      prompt.pending ||
      prompt.uncertain
    )
      return;
    await prompt.submitText(text, false, form);
  };
  const viewport = useRef<HTMLDivElement>(null);
  const window = useTimelineWindow(live, viewport);
  const snapshot = window.snapshot;
  const projection = useTimelineProjection(snapshot);
  const { hasMessages, turns } = projection;
  const disclosures = useMemo(() => new Map<string, boolean>(), [snapshot.sessionId]);
  const latestUser = live.state.messages.findLastIndex((message) => message.role === "user");
  const scroll = useAutoScroll({
    sessionId: snapshot.sessionId,
    streamId: live.streamId,
    userMessageIndex: latestUser < 0 ? -1 : (live.history?.start ?? 0) + latestUser,
    running: snapshot.operation === "prompt",
    activityKey: snapshot.operation === "compact" ? snapshot.compactionStartedAt : undefined,
    revision: snapshot,
    navigating: window.navigating,
  });
  const { activeCompaction: automatic, mcpRecovery: recovery, modelRetry } = snapshot.state;
  const lastRetry = snapshot.state.promptTimings?.at(-1)?.modelRetries?.at(-1);
  const retryInTimeline =
    lastRetry?.messageIndex === projection.offset + snapshot.state.messages.length &&
    lastRetry.attempt === modelRetry?.attempt;
  const bindViewport = useCallback(
    (node: HTMLDivElement | null) => {
      scroll.ref.current = node;
      viewport.current = node;
    },
    [scroll.ref],
  );
  const compacting = snapshot.operation === "compact" || !!automatic;
  const compactStartedAt = automatic?.startedAt ?? snapshot.compactionStartedAt;
  const looping =
    connected &&
    snapshot.operation === "prompt" &&
    !compacting &&
    !snapshot.state.pendingUserInputs?.length;
  useReadReceipt(live, connected && !window.detached, scroll.ref, scroll.endRef);
  const history = useTimelineHistory(
    snapshot.sessionId,
    turns,
    scroll.ref,
    scroll.releaseAnchor,
    snapshot,
    window.prepend,
  );
  const selectMessage = (index: number) => {
    scroll.releaseAnchor();
    history.cancel();
    history.show(index);
    window.select(index);
  };
  useWorkspaceMessageJump(live.sessionId, selectMessage);

  return (
    <TimelineDisclosures value={disclosures}>
      <HistoryMediaContext value={history.loading}>
        <MessageImageContext value={snapshot.sessionId}>
          <div className="timeline-region">
            <Suspense fallback={null}>
              <MessageNavigation
                key={snapshot.sessionId + ":" + snapshot.streamId}
                snapshot={live}
                hasLaterMessages={window.detached}
                viewport={scroll.ref}
                onSelect={selectMessage}
              />
            </Suspense>
            {(history.loading || window.loading) && (
              <div className="timeline-history-loading" role="status">
                <span className="timeline-history-spinner" aria-hidden="true" />
                {t("loadingMoreMessages")}
              </div>
            )}
            <div
              className="message-timeline"
              ref={bindViewport}
              onScroll={() => {
                if (history.onScroll()) scroll.onScroll();
              }}
              onWheel={(event) => {
                if (!window.loading) history.onWheel(event);
                if (!history.loading && event.deltaY > 0) window.forward();
              }}
              onTouchStart={history.onTouchStart}
              onTouchMove={(event) => {
                if (!window.loading) history.onTouchMove(event);
                if (!history.loading) window.forward();
              }}
              role="log"
              aria-live="off"
            >
              <div className="timeline-content" ref={scroll.contentRef}>
                {(history.error || window.error) && (
                  <button type="button" onClick={window.error ? window.retry : history.retry}>
                    {t("retry")}
                  </button>
                )}
                {!hasMessages && !looping && <p className="timeline-empty">{t("emptySession")}</p>}
                <OpenUiActionContext value={sendOpenUiAction}>
                  <TimelineMessages
                    key={snapshot.sessionId}
                    snapshot={snapshot}
                    projection={projection}
                    start={history.start}
                    userMessageRef={scroll.userMessageRef}
                    viewport={scroll.ref}
                    target={window.target}
                    onTarget={window.complete}
                  />
                </OpenUiActionContext>
                <ErrorNotice error={prompt.error} />
                {looping &&
                  !window.detached &&
                  (modelRetry ? (
                    !retryInTimeline && <ModelRetryStatus {...modelRetry} />
                  ) : (
                    <LoopingIndicator
                      label={recovery ? t(`mcpRecovery_${recovery.phase}`, recovery) : undefined}
                    />
                  ))}
                {compacting && (
                  <CompactionStatus
                    key={`${snapshot.sessionId}:${compactStartedAt}`}
                    running
                    connected={connected}
                    showDuration={!projection.runningTiming}
                    startedAt={compactStartedAt}
                  />
                )}
                <div ref={scroll.endRef} aria-hidden="true" />
              </div>
            </div>
            {(window.detached || !scroll.atBottom) && (
              <JumpToLatestButton
                running={looping}
                onClick={() => {
                  history.cancel();
                  flushSync(window.latest);
                  scroll.jump();
                }}
              />
            )}
          </div>
        </MessageImageContext>
      </HistoryMediaContext>
    </TimelineDisclosures>
  );
};

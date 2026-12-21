import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";

import type { SessionHistoryPage, SessionSnapshot } from "../../shared/protocol";
import { resumesHistory } from "../../shared/session-history";
import { projectTools } from "../../shared/tool-projection";
import { api } from "../lib/api";

type WindowPage = SessionHistoryPage & { sessionId: string };

/** A detached history window never replaces the live session or its SSE cursor. */
export const useTimelineWindow = (
  live: SessionSnapshot,
  viewport: RefObject<HTMLDivElement | null>,
) => {
  const [page, setPage] = useState<WindowPage>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const retry = useRef<() => void>(() => {});
  const [target, setTarget] = useState<{ key: string; request: number }>();
  const [selected, setSelected] = useState(false);
  const sequence = useRef(0);
  const previous = useRef(live);
  const [scope, setScope] = useState({ sessionId: live.sessionId, streamId: live.streamId });
  if (scope.sessionId !== live.sessionId || scope.streamId !== live.streamId) {
    const resumes = resumesHistory(previous.current, live);
    setScope({ sessionId: live.sessionId, streamId: live.streamId });
    setPage(page && resumes ? { ...page, streamId: live.streamId } : undefined);
    if (!resumes) setSelected(false);
    setTarget(undefined);
    setLoading(false);
    setError(false);
  }
  useLayoutEffect(() => {
    previous.current = live;
  }, [live]);
  const liveStart = live.history?.start ?? 0;
  const current =
    page?.sessionId === live.sessionId && page.streamId === live.streamId && page.start < liveStart
      ? page
      : undefined;
  const liveMessages = live.state.messages;
  const joined = current !== undefined && current.end >= liveStart;
  const messages = useMemo(() => {
    if (!current) return liveMessages;
    if (!joined) return current.messages;
    return [...current.messages.slice(0, liveStart - current.start), ...liveMessages];
  }, [current, joined, liveStart, liveMessages]);
  const historyTools = useMemo(() => (current ? projectTools(messages) : {}), [current, messages]);
  const tools = useMemo(
    () => (joined ? { ...historyTools, ...live.tools } : historyTools),
    [joined, historyTools, live.tools],
  );
  const snapshot: SessionSnapshot = current
    ? {
        ...live,
        operation: joined ? live.operation : "idle",
        history: {
          start: current.start,
          userStart: current.userStart,
          total: live.history?.total ?? live.state.messages.length,
        },
        state: {
          ...live.state,
          messages,
          isRunning: !!joined && live.state.isRunning,
          draft: joined ? live.state.draft : undefined,
        },
        tools,
      }
    : live;
  const cancel = () => {
    request.current?.abort();
    setLoading(false);
    setError(false);
  };
  useLayoutEffect(() => () => request.current?.abort(), [live.sessionId, live.streamId]);
  const load = (index: number, jump: boolean) => {
    cancel();
    const abort = new AbortController();
    request.current = abort;
    setLoading(true);
    const sessionId = live.sessionId;
    const streamId = live.streamId;
    retry.current = () => load(index, jump);
    void api<SessionHistoryPage>(
      "/sessions/" +
        encodeURIComponent(sessionId) +
        "/history?" +
        (jump ? "target=" : "after=") +
        index +
        "&streamId=" +
        encodeURIComponent(streamId),
      { signal: abort.signal, priority: "high" },
    )
      .then((result) => {
        if (abort.signal.aborted || result.streamId !== streamId) return;
        setPage((priorPage) =>
          !jump && priorPage?.end === result.start
            ? {
                ...priorPage,
                end: result.end,
                total: result.total,
                messages: [...priorPage.messages, ...result.messages],
              }
            : { ...result, sessionId },
        );
        if (jump) setTarget({ key: sessionId + ":" + index, request: ++sequence.current });
        setLoading(false);
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setLoading(false);
          setError(true);
        }
      });
  };
  const select = (index: number) => {
    cancel();
    setSelected(true);
    if (index >= liveStart && index < liveStart + live.state.messages.length) {
      setPage(undefined);
      setTarget({ key: live.sessionId + ":" + index, request: ++sequence.current });
      return;
    }
    const offset = snapshot.history?.start ?? 0;
    if (index >= offset && index < offset + messages.length)
      setTarget({ key: live.sessionId + ":" + index, request: ++sequence.current });
    else load(index, true);
  };
  return {
    snapshot,
    target,
    get navigating() {
      return selected;
    },
    loading,
    error,
    cancel,
    select,
    detached: !!current && !joined,
    retry: () => retry.current(),
    complete: () => setTarget(undefined),
    latest: () => {
      cancel();
      setPage(undefined);
      setSelected(false);
      setTarget(undefined);
    },
    prepend: current
      ? (earlier: SessionHistoryPage) => {
          if (earlier.streamId !== current.streamId || earlier.end !== current.start) return false;
          setPage({
            ...current,
            start: earlier.start,
            userStart: earlier.userStart,
            messages: [...earlier.messages, ...current.messages],
          });
          return true;
        }
      : undefined,
    forward: () => {
      const element = viewport.current;
      if (
        current &&
        !joined &&
        !loading &&
        !error &&
        element &&
        element.scrollHeight - element.scrollTop - element.clientHeight < 160
      )
        load(current.end, false);
    },
  };
};

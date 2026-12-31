import type { Frame, SessionEvent, SessionSnapshot } from "./protocol";
import { updateTools } from "./tool-projection";
import { mergeHistorySnapshot } from "./session-history";

export const applyEvent = (
  snapshot: SessionSnapshot,
  event: SessionEvent,
  messageIndex?: number,
): SessionSnapshot => {
  const next: SessionSnapshot = {
    ...snapshot,
    state: { ...snapshot.state },
    tools: updateTools(snapshot.tools, event),
  };

  const timing =
    event.type === "prompt_timing" || event.type === "model_retry" ? event.timing : undefined;
  if (timing) {
    next.state.promptTimings = [
      ...(next.state.promptTimings ?? []).filter((prior) =>
        timing.id ? prior.id !== timing.id : prior.userMessageIndex !== timing.userMessageIndex,
      ),
      timing,
    ];
  }

  if (event.type === "planning_changed") {
    next.state.planning = event.planning;
  } else if (event.type === "user_input_requested") {
    next.state.pendingUserInputs = [event.request];
  } else if (event.type === "user_input_resolved") {
    next.state.pendingUserInputs = (next.state.pendingUserInputs ?? []).filter(
      (request) => request.requestId !== event.result.request.requestId,
    );
  } else if (event.type === "approval_requested") {
    next.state.pendingApprovals = [
      ...(next.state.pendingApprovals ?? []).filter(
        (request) => request.requestId !== event.request.requestId,
      ),
      ...(event.interactive === false ? [] : [event.request]),
    ];
  } else if (event.type === "approval_resolved") {
    const { outcome, resolvedAt, request } = event.result;
    next.lastApproval = {
      outcome,
      resolvedAt,
      request: {
        sessionId: request.sessionId,
        requestId: request.requestId,
        toolName: request.toolName,
      },
    };
    next.state.pendingApprovals = (next.state.pendingApprovals ?? []).filter(
      (request) => request.requestId !== event.result.request.requestId,
    );
  } else if (event.type === "permission_changed") {
    next.state.permissionPreset = event.permissionPreset;
  } else if (event.type === "mcp_recovery") {
    next.state.mcpRecovery = event.recovery;
  } else if (event.type === "model_retry") {
    next.state.modelRetry = { attempt: event.attempt, maxRetries: event.maxRetries };
    if (snapshot.state.draft) {
      next.tools = { ...next.tools };
      for (const part of snapshot.state.draft.content) {
        if (part.type === "toolCall" && next.tools[part.id]?.status === "waiting") {
          delete next.tools[part.id];
        }
      }
    }
    next.state.draft = undefined;
    next.draftIndex = undefined;
  } else if (event.type === "agent_settled") {
    next.state.mcpRecovery = undefined;
    next.state.modelRetry = undefined;
  } else if (event.type === "context_budget") {
    next.state.contextBudget = event.budget;
  } else if (event.type === "compaction_start") {
    next.state.compactionWarning = undefined;
    next.state.activeCompaction = {
      startedAt: event.startedAt,
      historyMessageCount: event.historyMessageCount,
    };
  } else if (event.type === "compaction_end") {
    next.state.activeCompaction = undefined;
    next.state.compactionWarning = event.warning;
    if (event.checkpoint) next.state.compaction = event.checkpoint;
  } else if (event.type === "skills_loaded") {
    next.state.skillLoads = [
      ...(next.state.skillLoads ?? []).filter((row) => row.userTurn !== event.userTurn),
      { userTurn: event.userTurn, skills: event.skills },
    ];
  } else if (event.type === "session_title") {
    next.state.title = event.title;
    next.state.titleError = event.error;
  } else if (event.type === "message_end" && messageIndex !== undefined) {
    const messages = [...next.state.messages];

    const localIndex = messageIndex - (snapshot.history?.start ?? 0);
    if (localIndex < 0 || localIndex > messages.length) return next;
    messages[localIndex] = event.message;
    next.state.messages = messages;
    if (next.history)
      next.history = { ...next.history, total: Math.max(next.history.total, messageIndex + 1) };

    if (event.message.role === "assistant") {
      next.state.modelRetry = undefined;
      next.state.draft = undefined;
      next.draftIndex = undefined;
    }
  } else if ("message" in event && event.message.role === "assistant") {
    next.state.modelRetry = undefined;
    next.state.mcpRecovery = undefined;
    next.state.draft = event.message;
    next.draftIndex = messageIndex;
  }

  return next;
};

export const applyFrame = (snapshot: SessionSnapshot | undefined, frame: Frame) => {
  if (frame.type === "session.snapshot" || frame.type === "session.state")
    return mergeHistorySnapshot(snapshot, frame.snapshot);

  if (!snapshot) return undefined;

  if (frame.type === "run.accepted") {
    return {
      ...snapshot,
      operation: "prompt" as const,
      runId: frame.runId,
      requestId: frame.requestId,
      commandError: undefined,
      state: {
        ...snapshot.state,
        isRunning: true,
        error: undefined,
        contextBudget: undefined,
        activeCompaction: undefined,
        compactionWarning: undefined,
        modelRetry: undefined,
        mcpRecovery: undefined,
        outcome: "idle" as const,
      },
    };
  }

  return frame.type === "loop.event"
    ? applyEvent(snapshot, frame.event, frame.messageIndex)
    : snapshot;
};

# Session Events

Coding sessions forward the five [Agent events](../../../agent/src/docs/events.md) and add mcp_recovery, queue_changed, context_budget, compaction_start, compaction_end, prompt_timing, agent_settled, session_title, permission_changed, approval_requested and approval_resolved. Consumers send commands through instance methods and receive results through subscriptions.

## Subscribe

Given an existing session:

```typescript
const unsubscribe = session.subscribe((event) => {
  if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
    process.stdout.write(event.assistantMessageEvent.delta);
  }

  if (event.type === "agent_settled") {
    console.log("\nOutcome:", session.state.outcome);
  }
});

try {
  await session.prompt("Hello!");
} finally {
  unsubscribe();
}
```

See the full [SDK sample](../sdk.sample.ts) for construction and cleanup. It only prints text deltas, so waiting and tool-only turns can be silent; the CLI separately renders activity status.

## Event reference

| Event | Use |
| --- | --- |
| `message_start` | Begin a message or assistant draft. |
| `message_update` | Consume the original model stream update carried in `assistantMessageEvent`. |
| `message_end` | Display a completed message; this is not a disk-save acknowledgement. |
| `tool_execution_start` | Show the tool name/call ID and pending execution. |
| `tool_execution_end` | Show the matching result and `isError`. |
| `mcp_recovery` | Carries `recovery` with an input-local operation ID, phase, check attempt and maximum check count. SessionState.mcpRecovery exposes the latest update until the next assistant draft or settlement. See [MCP recovery](mcp.md#recovering-from-failures). |
| prompt_timing | Carries timing: PromptTiming at prompt start and generation end; upsert by id when present, otherwise by userMessageIndex for legacy records. Resume starts a new attempt with its own ID and message range. Completion precedes saving and does not imply success or a durable save. |
| `context_budget` | Carries the complete estimated input and response reserve before every main request, including rejected requests and tool continuations. See [context budget](context-budget.md). |
| `compaction_start` | Automatic summarization started within a prompt; carries `startedAt` and live `historyMessageCount`. |
| `compaction_end` | Automatic preparation finished; carries optional saved checkpoint ID/boundary/count/time and optional error. Summary text and usage are not broadcast. When the original request can proceed after a failure, `warning` carries `timeout`, `summary_failed` or `no_reduction`. The current session exposes the same code as `compactionWarning`. |
| `agent_settled` | An accepted prompt's execution and save attempt have finished. Inspect outcome and pending-save state. |
| `session_title` | Title display changed or generation failed; carries title and optional error. May arrive after a run settles. |
| permission_changed | Managed permission selection saved; carries permissionPreset. No prompt run ID is needed. |
| `approval_requested` | Carries the approval request snapshot and an interactive flag. False records an immediate decision without a user prompt; omitted means interactive for compatibility. Can occur outside a prompt. |
| `approval_resolved` | Carries the request and final outcome in `result`; removes the matching pending request. |

Approval events are paired by request ID, including unavailable, rejected and cancelled outcomes. A normal event subscription does not make approval available: a trusted host must explicitly register an interaction handler. See [approvals](approvals.md) for registration, decision submission, timeout and lifecycle behavior.

The initial fallback title is published immediately and again after saving; a title event alone is not a history-save acknowledgement. Title errors are exposed separately in `state.titleError` and never change the main run outcome. See [session titles](session-titles.md).

`agent_settled` fires for accepted prompts even when model preflight fails. Validation failures before acceptance, such as a concurrent prompt, do not start a run or emit it. Model switching and flushing do not emit prompt lifecycle events.

`state.activeCompaction` exposes transient automatic activity and clears on completion, cancellation or failure. The prompt remains running, preserving its run identity, Stop behavior and reconnect timing. Manual compaction continues using the host command lifecycle. A compaction end event does not mean the prompt has settled or that its final response has been saved.

## Completed messages and drafts

`state.messages` is completed history; `state.draft` is the current assistant partial. Draft state clears at assistant completion and run finalization. On explicit Stop, coding-agent emits message_end for retained partial text marked aborted before the completed prompt_timing event and save; unfinished tool calls and thinking are excluded from that snapshot. Do not append every delta into a persistent message list.

`agent_settled` means stopped, not necessarily successful or saved. `state.outcome` is `success`, `error`, or `cancelled` after finalization; `hasPendingSave` reports retained unsaved history. `prompt()` still rejects on failure, so handle its promise as well as events.

## Listener isolation

Each session listener receives its own cloned event. Session callbacks are invoked synchronously, but returned promises are not awaited. Thrown/rejected listener errors are recorded in `state.listenerErrors` without failing the run. That list is cumulative for the session; asynchronous listener work can finish after `prompt()` settles.

Subscriptions belong to one session instance. Rebind them when [AgentSessionRuntime](sessions.md#replace-the-active-session) replaces that instance. Unsubscribe when the host no longer needs updates.

## Source

For independently persisted execution records, see [telemetry](telemetry.md). Session subscriptions alone are not durable logging.

[session types](../core/types/session.ts), [agent-session.ts](../core/agent-session.ts), [agent-session.test.ts](../core/agent-session.test.ts), and [interactive output](../modes/interactive/interactive-output.ts).

## Queue Changes

queue_changed signals an input or scheduling change. Read state.queue, state.canResume and state.isRunning. The snapshot owns message bodies; events do not duplicate them. See [message queue](message-queue.md).

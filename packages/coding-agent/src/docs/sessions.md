# Sessions and Recovery

A coding session keeps conversation history across prompts. Each prompt creates a fresh Agent from committed messages, then stores the complete resulting history after the run finishes or fails.

## Create or restore

```bash
pnpm run coding-agent
pnpm run coding-agent --continue
pnpm run coding-agent --session /path/to/session-id/meta.json
pnpm run coding-agent --no-session
```

A new persistent session immediately creates its metadata file. Continuing uses the most recently updated session in the current workspace; if none exists, it creates one. Opening uses an exact file path, not a fuzzy ID search.

SDK consumers supply one of these managers to `createAgentSession({ sessionManager })`:

| API | Behavior |
| --- | --- |
| `SessionManager.inMemory(cwd?)` | Empty history with no file. |
| `SessionManager.create(cwd, sessionDir?)` | Empty persistent session. |
| `SessionManager.draft(cwd, sessionDir?)` | Draft with a stable ID and target path; no file until a commit contains a user message. |
| `SessionManager.open(path)` | Restore and validate a Loop JSONL file. |
| `SessionManager.continueRecent(cwd, sessionDir?)` | Resume most recent or create. |
| `SessionManager.list(cwd, sessionDir?)` | List supported session metadata for the canonical workspace, newest first; unsupported formats are excluded without changing files. |
| `manager.markRead(messageCount)` | Persist unread: false only when the viewed message count matches saved history; return false for stale counts. |
| `manager.markUnread()` | Persist unread: true for nonempty saved history; return false for empty history. |
| manager.setPinned(pinned) | Persist optional header pinnedAt, preserving history and activity; return its timestamp or undefined after unpinning. |
| manager.setBookmark(messageIndex, bookmarked) | Persist an explicit bookmark state for a saved user message and return sorted bookmark indexes; preserve messages and activity timestamps. |

List summaries include messageCount and userMessageCount so hosts can distinguish drafts from conversations. Draft metadata edits remain in memory; the first commit containing any user message, including attachments, creates the history file with the same ID and accumulated metadata. A failed first save retains pending history for flush. Web opts into drafts; the default CLI/SDK create method still persists empty sessions immediately. Uncommitted drafts do not survive process exit.

Malformed session files reject rather than being silently repaired or skipped. A restored session requires its stored cwd to exist. See [session format](session-format.md) for the storage contract.

## Completed history

Read `session.state.messages` after finalization for user, assistant, and matching tool-result messages. It returns the full history, not just this prompt's additions. Live streaming drafts remain separate; explicit Stop retains visible partial text as an aborted assistant history entry without unfinished tools or thinking, and neither system prompt nor tool declarations accumulate as conversation entries.

The manager commits one full snapshot at the end of each prompt, including model errors and cancellation. New storage appends message bytes, then atomically publishes metadata describing the committed range. Metadata-only saves leave messages and indexes unchanged. Legacy JSONL sessions migrate on explicit open; see [session storage](session-format.md). A `message_end` event does not mean that snapshot has been persisted.

New completed output also sets header unread to true; runs without output and repeated saves preserve it. Read session.state.unread or manager.unread for the current flag, and use manager.markRead(messageCount) after viewing completed output. Use manager.markUnread() to manually flag saved history. Both methods preserve timestamps. markRead rejects pending saves. Hosts can publish their own UI notifications after success. See [session format](session-format.md) for stale-receipt handling.

[Runtime metadata](runtime-context.md) is committed separately from originals. Explicit Skill instructions expand only in model user input; current permissions update the system prompt and its section checkpoints. Legacy snapshots remain unchanged. Manual [compaction](compaction.md) preserves originals and changes only subsequent model input. Title inputs, counts and history indexes remain stable.

[Session titles](session-titles.md) are independent header metadata and may finish after a prompt. History/model/title writes serialize within one manager. Call `waitForTitle()` before disposal to retain generated titles, or `abort()` to cancel and drain both the main run and title work. Runtime replacement cancels and drains old title work before opening another writable session.

[Approval requests](approvals.md) are session-owned, in-memory interaction state. Pending requests block new prompts, permission/model/title changes and session replacement until settled or cancelled. Abort cancels them, and run finalization drains outstanding requests before saving. Idle disposal cancels them before clearing observers. No approval request, decision or handler is restored from session storage; rebind the handler when replacing a session.

## Prompt duration

Each accepted prompt records wall time in optional state.promptTimings, using PromptTiming with an optional stable id, the zero-based userMessageIndex, an inclusive messageStartIndex and exclusive messageEndIndex, startedAt and optional finishedAt in Unix milliseconds. Resumed attempts share the original user anchor but get distinct IDs and ordered history ranges. stopped marks explicit cancellation; repeated Stop/Resume preserves each completed attempt. Older timing records without IDs or ranges remain supported. Measurement begins at acceptance and ends after model/tool generation, including failures, cancellation and approval waits. Saving, retries and background title generation are excluded. Preflight failures without a new user message leave no stored timing. This metadata never enters model requests.

The prompt_timing event publishes start and finish snapshots. SessionManager.getPromptTimings() returns cloned completed timings, including pending state after a save failure. Reopening or flushing preserves the original duration. Earlier sessions without timings remain valid; no elapsed time is inferred from message timestamps.

## Save failure

If storage fails before metadata publication, the previous committed range remains readable and the attempted snapshot stays in memory. An uncommitted tail is ignored and truncated on retry. `state.hasPendingSave` becomes true; new prompts, model changes, session replacement, and disposal reject until saving succeeds.

A pending history save rejected with `Session version conflict` sets `SessionManager.hasSaveConflict`. A stale `flush()` fails again. Call `await manager.saveConflictCopy()` to publish the pending snapshot under a new session ID in the same collection. It returns the new metadata path and clears the pending state only after publication. The copy is written in a private staging directory and published by a single rename. If writing or publication fails, Loop removes only that attempt’s staging directory and keeps the snapshot in memory for retry. The winning session stays unchanged. Registered artifact files and their catalog stay with the original session. Dispose the stale session and reopen the returned path or the winner before continuing.

For `Session write lock timeout`, wait for the active writer to finish before retrying. A retry still checks the version.

For a storage failure, keep the live session, repair the directory or storage issue, and call `await session.flush()`. This writes the retained snapshot without running tools or requesting the model again. If execution and saving both fail, `prompt()` rejects with an `AggregateError` containing both failures.

For conflicts, Print mode saves a separate session automatically, reports its path on stderr and exits nonzero even with closed stdin. Interactive users can enter `/quit` to save the copy and exit. If storage fails while saving the copy, the CLI retains the pending snapshot and waits for `/flush` to retry the copy. An SDK host is responsible for retaining its session and offering a recovery path instead of unconditionally discarding it in cleanup.

## Replace the active session

`AgentSessionRuntime` owns one current session. Create it with `createAgentSessionRuntime(factory, { cwd, sessionManager, model? })`; the factory returns `Promise<{ session: AgentSession }>` and normally delegates to `createAgentSession` with host settings and tools.

| Member | Behavior |
| --- | --- |
| `session`, `cwd` | Current session and its canonical workspace. |
| `newSession()` | Empty history preserving selected model, cwd, and persistent/in-memory mode. |
| `switchSession(path)` | Restore history/model/cwd from another session file. |
| `setRebindSession(callback?)` | Attach consumers to the new session after replacement. |
| `dispose()` | Await cancellation and dispose the current session. Rejects when replacement is active or a save remains pending. |

Both replacements return `{ cancelled: false }` on success. Busy operations reject; there is no deferred switch queue. A preparation failure preserves the previous session. Rebind callbacks run after the replacement is installed; a rebind failure does not roll back to the previous session.

Subscriptions remain attached to their session instance. Remove the previous subscription and attach a new one inside the rebind callback. Runtime factories recreate tools/resources for the target cwd.

## Limits

Prompts are passed to the model runtime without a Loop-specific estimated-context rejection. Full text and history consume memory and model context; the provider can reject excessive requests through the normal prompt error flow. Loop does not truncate user content automatically.

There is no branching, fork/import API, periodic background checkpointing, crash replay, or cross-process write coordination. [Automatic compaction](compaction.md) saves live history together with each accepted summary checkpoint before the next main request. A forced exit can still lose work since the latest successful save. Atomic rename does not promise power-loss durability or exactly-once tool effects. Keep conversation files private; tool results may contain source text, local paths, or sensitive output.

## Source

[session-manager.ts](../core/session-manager.ts), [agent-session.ts](../core/agent-session.ts), [agent-session-runtime.ts](../core/agent-session-runtime.ts), [session tests](../core/session-manager.test.ts), and [save recovery](../modes/save-recovery.ts).

## Queued Inputs and Stopped Work

Use [message queue and resume](message-queue.md) to enqueue inputs during generation, edit/reorder/delete them, select a safe steering boundary, and continue stopped work. Stop preserves the in-memory queue and pauses draining. Resume uses completed history without duplicating current input. Queue state survives browser reconnection to a live instance but is not restored after server restart.

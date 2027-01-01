# Loop coding-agent

A CLI and TypeScript SDK built on the existing [Loop Agent](../agent/README.md). Coding-agent owns model configuration, built-in tools, resources, and persistent sessions. Every prompt creates a fresh Agent with completed history.

Import from [index.ts](src/index.ts). This private pnpm workspace package owns its dependencies and public SDK/CLI exports. The root `@loop-harness/loop` distribution bundles it.

## Start

Manual context compaction is available through interactive `/compact`, Web composer `/` → **Compact**, or SDK `session.compact()`. Originals remain saved while the next request uses a summary and recent turns. See [compaction](src/docs/compaction.md) for cancellation and recovery.

From the project root, install with `pnpm install` and configure [a model](src/docs/models.md). Then choose a consumer:

```bash
pnpm run coding-agent
pnpm run coding-agent --print "Read package.json and explain the scripts."
node --conditions=loop-source --import tsx packages/coding-agent/src/sdk.sample.ts "Hello, what time is it now?"
```

The CLI is interactive by default. The SDK sample performs one request workflow and exits; it keeps history in memory. Both default to OpenAI GPT-5.5 and support a custom URL through model configuration.

## Features

| Feature | Documentation |
| --- | --- |
| Investigate, review and confirm implementation plans | [Plan mode](src/docs/plan-mode.md) |
| Schedule project prompts and inspect runs | [Scheduled tasks](src/docs/schedules.md) |
| Embed Loop and call the public API | [SDK](src/docs/sdk.md) |
| Interactive commands and Print mode | [CLI](src/docs/cli.md) |
| Model selection, credentials, custom URLs | [Models](src/docs/models.md) |
| Configuration files and environment | [Settings](src/docs/settings.md) |
| Queue, reorder, steer, stop and resume inputs | [Message queue](src/docs/message-queue.md) |
| Create, restore, replace, and save sessions | [Sessions](src/docs/sessions.md) |
| Register session-owned workspace deliverables | [Session artifacts](src/docs/artifacts.md) |
| Preserve and restore archive membership | [Session archive](src/docs/session-archive.md) |
| Automatic titles, renaming and regeneration | [Session titles](src/docs/session-titles.md) |
| On-disk JSONL schema | [Session format](src/docs/session-format.md) |
| Stream output and observe run completion | [Events](src/docs/events.md) |
| Opt in to anonymous run and provider save counts | [Usage reports](src/docs/analytics.md) |
| Record execution events to local logs | [Telemetry](src/docs/telemetry.md) |
| Inspect trace event names and business mappings | [Trace events](src/docs/trace-events.md) |
| Investigate local import failures | [Diagnostics](src/docs/diagnostics.md) |
| Store reusable documents across projects | [Knowledge library](src/docs/library.md) |
| Set up local models and search task sources | [Semantic retrieval](src/docs/knowledge.md) |
| Read, search, bash, edit, and write | [Tools](src/docs/tools.md) |
| Configure MCP servers and discover external tools in the background | [MCP servers](src/docs/mcp.md) |
| Discover and call tools through isolated JavaScript | [Codemode](src/docs/codemode.md) |
| Install, discover, select and load task workflows | [Skills](src/docs/skills.md) |
| Session permission presets and native file sandboxing | [Permissions](src/docs/permissions.md) |
| Ask users for choices and missing requirements | [User input](src/docs/user-input.md) |
| Request, answer and cancel host approvals | [Approvals](src/docs/approvals.md) |
| Run local speech recognition and synthesis | [Voice runtime](src/docs/voice.md) |
| Discover project instructions | [Context files](src/docs/context-files.md) |
| Track system permissions and expand selected Skill instructions | [Runtime context](src/docs/runtime-context.md) |
| Trace model messages to complete history and runtime snapshots | [Model input projection](src/docs/model-input-projection.md) |
| Check complete model input and reserve response capacity | [Context budget](src/docs/context-budget.md) |
| Summarize older model input while preserving original history | [Compaction](src/docs/compaction.md) |

Each page covers one feature, with usage first, API or configuration reference, current behavior and limits, and links to source/tests. The README is the entry point, keeping feature details in `docs/`.

## Samples and validation

- [cli.sample.sh](src/cli.sample.sh): executable CLI usage, custom endpoint flags, and session restore.
- [sdk.sample.ts](src/sdk.sample.ts): model setup, session creation, text subscriptions, prompting, cancellation, and cleanup through public SDK exports.

Samples use real configured models and can execute enabled tools. Tests use local synthetic endpoints and temporary directories; the interactive PTY test requires Python 3.

```bash
pnpm exec vitest run packages/coding-agent/src
pnpm run typecheck
pnpm run check
```

Coding-agent supports Loop's sequential Agent, editable input queue, steering, cancellation, local voice runtime and JSONL history, including manual and automatic [context compaction](src/docs/compaction.md).

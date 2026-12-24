# Loop Web Frontend

A React interface for local chat. It sends commands over HTTP and receives session state over SSE. The frontend does not call models, execute tools, or read the filesystem directly; the Web backend provides these capabilities through the public coding-agent SDK.

## Start

From the project root:

```bash
pnpm dev
```

Configure a service in **Settings → Models**, then add a project and create a session. Existing sessions keep their selected model; change it in the composer's model settings menu. React and CSS support hot updates; backend source changes require a restart. See the [Web README](../../README.md) for installation.

## Features

| Feature | Documentation |
| --- | --- |
| Manage local documents and attach them to tasks | [Knowledge library](docs/library.md) |
| Create projects, select source folders, and navigate sessions | [Projects and sessions](docs/projects.md) |
| Compose, send, cancel, and retry after failure | [Chat input](docs/chat.md) |
| Browse, preview and reuse chat deliverables | [Artifacts](docs/artifacts.md) |
| Local dictation, foreground voice calls and speech settings | [Voice input and calls](docs/voice.md) |
| Markdown, Mermaid, thinking, tool results, and copying | [Message rendering](docs/messages.md) |
| Custom providers and the current session's model | [Model settings](docs/models.md) |
| Configure, enable and discover MCP servers | [Integration settings](docs/integrations.md) |
| SSE subscriptions, snapshots, and reconnection | [Streaming state](docs/events.md) |
| Answer questions with choices or text | [User input](docs/user-input.md) |
| Per-session permissions and allow-once/reject controls | [Permissions and approvals](docs/permissions.md) |
| Layout, language, appearance, and browser storage | [Interface preferences](docs/preferences.md) |
| Microsoft sign-in, tunnel controls and device pairing | [Remote connection settings](docs/remote-access.md) |
| Mobile controls, installation, updates and offline page | [Mobile layout and PWA](docs/pwa.md) |

Each page covers one feature: usage, contracts, lifecycle, limits, and links to source and colocated tests. Components use arrow functions with matching CSS and test files. Hooks and utilities are split by responsibility.

## Validation

Run the matching tests for changed components, hooks, or utilities. For documentation-only edits, check links and content without running the full application suite. To check the entire frontend, run from the project root:

```bash
pnpm exec vitest run packages/web-ui/src/frontend
```

The [Web workspace](../../package.json) owns dependencies and development scripts; the frontend has no separate package.json. See the [backend documentation](../backend/README.md) for service contracts.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/brand-dark.svg">
    <img src="docs/assets/readme/brand-light.svg" width="32%" alt="Loop — local-first, open-source coding harness.">
  </picture>
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/assets/readme/terminal-dark.png">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/readme/terminal-light.png">
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/terminal-dark.gif">
    <img src="docs/assets/readme/terminal-light.gif" width="66%" alt="Terminal typing Loop Web, CLI and TypeScript SDK examples, then dissolving them into dust. The leading prompt stays visible.">
  </picture>
</p>

<p align="center">
  <a href="https://codewithloop.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/website-dark.svg"><img src="docs/assets/readme/website-light.svg" alt="Loop website"></picture></a>
  <a href="https://www.npmjs.com/package/@loop-harness/loop"><img src="https://img.shields.io/npm/v/@loop-harness/loop?style=flat&amp;logo=npm&amp;logoColor=white" alt="npm: @loop-harness/loop version"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/runtime-Node.js%2024%2B-5FA04E?style=flat&amp;logo=nodedotjs&amp;logoColor=white" alt="Runtime: Node.js 24 or newer"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/language-TypeScript-3178C6?style=flat&amp;logo=typescript&amp;logoColor=white" alt="Language: TypeScript"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-D4A72C?style=flat" alt="Software license: Apache 2.0"></a>
</p>

# Loop

Loop is an open-source, local-first AI coding agent built with TypeScript. It uses the model you choose to read code, edit files, and run tests in your projects. You can approve a single file change while keeping the session read-only.

[Download Desktop](https://codewithloop.com/) · [Run in a browser](#web) · [CLI](#cli) · [TypeScript SDK](#typescript-sdk) · [Docs](https://codewithloop.com/docs/)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/product-desktop-dark.webp">
    <img src="docs/assets/readme/product-desktop-light.webp" width="756" alt="Loop Desktop showing a five-stop New York walking route, a Skill in the message composer, and the Times Square website in Loop Sandbox Browser.">
  </picture>
</p>

## Quick start

Desktop includes Node.js. The Web, CLI, and SDK examples require [Node.js 24 or later](https://nodejs.org/). Remote model providers receive [request data](#permissions-and-privacy) and may charge for usage.

### Desktop

[Download Loop](https://codewithloop.com/) for macOS 14+ (Apple silicon or Intel) or Windows 10/11 (x64). See [Desktop requirements](packages/desktop/README.md#operating-systems-and-processors).

### Web

From a project outside the Loop source tree, start the local service and open the Web UI in your browser.

```bash
npx @loop-harness/loop web
```

In Desktop or Web, go to **Settings → Models** and [add a provider](packages/web-ui/src/frontend/docs/models.md). Choose a model that supports tool calls, open a project, and try [approving a file change](#see-loop-in-action).

If `npx` cannot find the `loop` executable inside a Loop checkout, npm may have selected the local package. Follow [Local development](#local-development) to run from source.

### CLI

Explore the CLI without making a model request.

```bash
npx @loop-harness/loop --help
```

Set `LOOP_AI_PROVIDER`, `LOOP_MODEL`, and `LOOP_AI_API_KEY` in your environment or a local `.env` file. See [model configuration](packages/coding-agent/src/docs/models.md) for custom endpoints. In a project with a `package.json`, ask one question and print the answer.

```bash
npx @loop-harness/loop --tools read --print "Read package.json and list the test scripts."
```

Run `npx @loop-harness/loop` without arguments for an [interactive session](packages/coding-agent/src/docs/cli.md).

### TypeScript SDK

Install the package in your own Node.js project. Export the [model settings](packages/coding-agent/src/docs/models.md) from the CLI example in your shell. The SDK does not load `.env` files automatically.

```bash
npm install @loop-harness/loop
```

Save this as `example.mts` and run `node example.mts` from the project root. It asks the same question in an [in-memory session](packages/coding-agent/src/docs/sdk.md) using the built-in read tool.

```typescript
import { createAgentSession, messageText, SessionManager } from "@loop-harness/loop";

const { session } = await createAgentSession({
  sessionManager: SessionManager.inMemory(),
  tools: ["read"],
});

try {
  await session.prompt("Read package.json and list the test scripts.");
  console.log(messageText(session.state.messages.at(-1)));
} finally {
  await session.abort();
  session.dispose();
}
```

## Why Loop

- **Work locally.** Loop runs on your computer and stores project conversations and settings there.
- **Choose a model.** Use a [supported provider, custom gateway, or compatible local endpoint](packages/coding-agent/src/docs/models.md).
- **Control changes.** Set [session permissions](#permissions-and-privacy) and inspect operations that need additional access.
- **Resume work.** Reopen [saved sessions](packages/coding-agent/src/docs/sessions.md) and [compact long conversations](packages/coding-agent/src/docs/compaction.md) while retaining the original history.
- **Extend the agent.** Load [Skills](packages/coding-agent/src/docs/skills.md) for repeatable workflows and connect [MCP tools](packages/coding-agent/src/docs/mcp.md) through the Web UI or SDK.
- **Continue on your phone.** [Pair a device](packages/web-ui/src/backend/docs/remote-access.md) through a private tunnel to resume desktop tasks. The Web UI also supports [local voice input and calls](packages/web-ui/src/frontend/docs/voice.md).

## See Loop in action

What happens if you approve one write and the agent tries to change the same file again?

1. In Desktop or Web, open an empty project and select **Read only** beside the message box.
2. Ask Loop to use the built-in `write` tool to create `status.txt` containing `draft`. Expand **Operation details** and choose **Allow once** only if the request shows that file write. Decline any request to run an unrestricted shell command for this exercise.
3. After the write succeeds, ask Loop to use `write` again to replace the contents with `ready`. Choose **Deny** on the new request.

Open `status.txt`. It should still contain `draft`, and the session should still say **Read only**. The [approval](packages/web-ui/src/frontend/docs/permissions.md) covered a single replacement. If another process changes the file while approval is pending, Loop rejects the stale operation.

## Permissions and privacy

| Session preset | Built-in file tools |
| --- | --- |
| Read only (default) | Read files and request approval for individual writes or edits. |
| Workspace write | Modify ordinary files in the workspace. Writes outside it need approval. |
| Full access | Write with the host user's permissions without asking. |

In both restricted presets, built-in file tools cannot write to protected Loop storage, even with approval.

**Shell commands.** Approving an unrestricted command gives that invocation and its children the host user's file, network, and environment access. Restricted Bash uses Seatbelt on macOS and requires Bubblewrap with working user namespaces on Linux. Windows does not support restricted Bash. See [sandbox limits](packages/coding-agent/src/docs/permissions.md) and [approval scope](packages/coding-agent/src/docs/approvals.md).

**Data and costs.** Read access can extend beyond the workspace. If you choose a remote model, requests can include project context and tool results, even in a read-only session. Provider charges may apply. By default, file-backed sessions save [local execution traces](packages/coding-agent/src/docs/telemetry.md) that can contain prompts, code, and tool output.

## Architecture

Loop’s coding harness runs a single agent. The [coding session](packages/coding-agent/README.md) manages permissions, tools, and persistence. The [agent loop](packages/agent/src/agent-loop.ts) calls the model and runs requested tools in sequence. Events flow back to callers through subscriptions.

```mermaid
flowchart LR
  UI[Desktop and Web] --> Session[Coding session]
  CLI[CLI] --> Session
  SDK[TypeScript SDK] --> Session
  Session --> Agent[Agent loop]
  Agent --> Model[Model API]
```

## Documentation

| Topic | Guide |
| --- | --- |
| Using Loop | [Web UI](packages/web-ui/README.md) · [Desktop](packages/desktop/README.md) · [CLI](packages/coding-agent/src/docs/cli.md) |
| Building integrations | [Coding agent](packages/coding-agent/README.md) · [SDK](packages/coding-agent/src/docs/sdk.md) · [Events](packages/coding-agent/src/docs/events.md) |
| Internals | [Agent loop](packages/agent/README.md) · [Local traces](packages/telemetry/README.md) |
| Releases | [Published docs](https://codewithloop.com/docs/) · [Changelog](CHANGELOG.md) · [Release process](docs/releases.md) |
| Project resources | [Website](website/README.md) · [README artwork](docs/assets/readme/README.md) |

## Local development

From the repository root, use Node.js 24+ and pnpm 11 to install dependencies from the committed lockfile and start the Web UI with hot reloading.

```bash
pnpm run sync
pnpm dev
```

See [Development and distribution](docs/development.md) for CLI setup, production builds, and package verification.

## Contributing

Read the [contribution guide](CONTRIBUTING.md) for validation and pull request checks. Run tests that cover your changes. Report security concerns through the [security policy](SECURITY.md).

## License scope

The [Apache License 2.0](LICENSE) covers the software and documentation, except for the Loop icon artwork identified in the [brand asset policy](packages/web-ui/src/docs/assets/loop-brand/BRAND-ASSETS.md). That artwork is reserved under the separate policy, including copies in documentation and Loop-Icon-Delivery.zip. This exception does not restrict the software code or grant trademark rights. Bundled fonts remain under their own [SIL Open Font License](packages/web-ui/src/docs/assets/loop-brand/fonts/OFL.txt). The original MIT notice is retained in [LICENSE](LICENSE) for previously distributed portions. Earlier MIT releases keep their original terms.

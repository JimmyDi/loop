---

title: "What happens on the second write after you click Allow once in Loop?"
summary: "Two writes target the same path in a read-only session. Follow the approval from the Web UI to the file on disk, then change the file while a decision is pending."
author: Di
category: engineering
publishedAt: 2026-12-20
draft: false
---

A coding agent proposes two writes to the same file in a single turn. You approve the first one. Does the second write go through?

In Loop 0.13.0, a session set to **Read only** asks again. You can verify this without a model account. An [integration test](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/approvals/tool-approvals.test.ts) supplies both calls and checks the actual file in a temporary workspace.

## 1. Watch the file on disk

The first call to the built-in `write` tool proposes creating `nested/file` with the text `approved`. The test grants that request once. The tool creates the file.

The second call proposes replacing the same file with `denied`. Loop issues a fresh request. The test rejects it. The second tool result carries an error, the file still contains `approved`, and the session and its saved header both say `read-only`.

In the Web UI, expand **Operation details** to inspect the target and proposed content. A card can say `workspace-write` while the session selector still says **Read only**. The card describes the access this operation needs. The selector tells you what the next call can do by default.

## 2. Follow one decision

Loop's [agent loop](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/agent/src/agent-loop.ts) runs tool calls in order. The second call waits for the first result. That order makes this example easy to trace. The coding session enforces the permission rules.

Before asking, the file tool resolves the target, records the current file state and computes a digest of the proposed bytes. The session associates the request with the active call. When you choose **Allow once**, that call receives a private permit for the proposed replacement. The file tool consumes the permit and rechecks the target before writing.

One consequence is extra prompts. A tool that rewrites a file repeatedly needs a fresh decision for each restricted write. Choosing **Workspace write** separately changes that trade-off for ordinary files inside the workspace.

## 3. Change the file while the card is open

Suppose an editor saves a newer version before you approve the pending edit. The [file check](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/permissions/file-approval.ts) detects the change and the operation fails. The newer contents survive. A [second test](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/permissions/file-approval.test.ts) also covers a redirected symbolic link and a replaced parent directory.

These checks reduce the window for conflicting changes. Another process can still race a filesystem operation. Check the tool result to see whether the approved write succeeded.

## 4. Reproduce both cases

From the [Loop source tree](https://github.com/JimmyDi/loop/tree/v0.13.0) with Node.js 24 or newer and pnpm 11 installed, run these commands at the repository root.

```bash
pnpm install --frozen-lockfile
pnpm exec vitest run packages/coding-agent/src/core/approvals/tool-approvals.test.ts packages/coding-agent/src/core/permissions/file-approval.test.ts
```

This example covers managed built-in file tools. An approved unrestricted shell command runs with the host user's permissions. Model requests can also reach a remote provider while the session is read-only. See the [permission limits](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/docs/permissions.md) before working with private code.

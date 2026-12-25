---

title: "QuickJS CodeMode in Loop: Orchestrating MCP Tools Without Bloating Model Context"
summary: "How Loop isolates MCP tool discovery and execution inside a QuickJS WebAssembly worker with sequential nested approvals, strict output caps, and explicit no-rollback semantics."
author: Di
category: engineering
publishedAt: 2026-12-25
draft: false
---

Connecting several MCP servers to a coding agent creates two compounding context problems. First, every server's tool schemas are injected into the initial prompt whether the current turn needs them or not. Second, every intermediate API response — directory listings, search results, issue dumps — lands directly in conversation history before the model can filter what it actually needs.

Loop addresses both problems with `codemode`, a single tool that runs model-written JavaScript inside an isolated QuickJS WebAssembly worker. When a run has ready MCP tools or host-provided script tools, `coding-agent` exposes `codemode` automatically while keeping MCP tool schemas out of the initial model request. The minimal `@loop/agent` loop itself stays unchanged.

This article covers the runtime boundaries, discovery catalog, approval bridge, output guardrails, and known limitations in [Loop `v0.13.0`](https://github.com/JimmyDi/loop/tree/v0.13.0).

## 1. Keeping MCP schemas out of the initial prompt

Instead of registering dozens of MCP tool definitions directly with the model runtime, `coding-agent` injects a short directory of ready server summaries in `<mcp_servers>` and exposes one `codemode({ code })` entry point. The model discovers tools on demand inside a script:

```javascript
const matches = await searchTools("list directory", { namespace: "filesystem" });
text(matches);
text(await describeTool(matches[0].name));
```

After inspecting the returned schema, a follow-up script invokes the discovered tool and emits only the fields relevant to the task:

```javascript
const matches = await searchTools("list directory", { namespace: "filesystem" });
const result = await tools[matches[0].name]({ path: "<allowed-directory>" });
text(result.content);
```

The catalog in [`catalog.ts`](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/codemode/catalog.ts) splits identifiers (`camelCase`, `snake_case`, namespaces) and weights rarer terms more heavily across tool names, descriptions, server IDs, and top-level parameter names. Empty searches still return an empty array; if a script misses a search and invokes no nested tool, the receipt lists available namespaces. Unknown tool names in `describeTool` or missing `tools.<name>` accesses surface up to three nearby identifiers so the model can recover on the next turn without loading the entire catalog.

| Helper                                             | Contract                                                                                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `await searchTools(query, { limit?, namespace? })` | Search tool names, descriptions, server IDs, and top-level parameter names. Default limit 10, max 50, query up to 1,000 characters.    |
| `await describeTool(name)`                         | Return one tool's name, description, namespace, and complete parameter schema.                                                         |
| `await describeNamespace(serverId)`                | List names and descriptions for one exact server ID or `builtin`.                                                                      |
| `await tools[name](args)`                          | Execute a nested call sequentially; MCP tools and image-returning built-ins resolve to `{ content }`, other built-ins resolve to text. |
| `text(value)` / `return value` / `image(block)`    | Emit only the selected text or base64 image blocks into the model's tool result.                                                       |

## 2. Isolation inside a QuickJS WebAssembly worker

Every `codemode` invocation in [`tool.ts`](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/codemode/tool.ts) starts a fresh QuickJS WebAssembly VM inside a separate Node worker via `@earendil-works/pi-codemode`. Scripts receive only isolated JSON tool bridges — never Node globals, host runtime objects, filesystem APIs, network `fetch`, module imports, or timers.

Resource and lifecycle limits are enforced at the host boundary:

| Limit                        | Default / Cap                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| Script source size           | Up to 64 KiB                                                                                      |
| Nested tool calls per script | Up to 64 calls (enforced sequentially even under `Promise.all`)                                   |
| QuickJS VM heap              | 256 MiB                                                                                           |
| Script deadline              | 5 minutes default; configurable on line 1 via `// @options: {"timeout_ms": ...}` up to 60 minutes |
| Emitted text budget          | 20 KiB and ~5,000 tokens default (`max_output_tokens` can lower it)                               |
| Emitted image budget         | 4 MiB decoded total; excess images are explicitly omitted                                         |

Scripts start fresh on every invocation. Runtime `store`/`load` writes exist only for the current script and are never persisted across calls. `codemode` cannot call itself, and a host custom tool named `codemode` is rejected rather than shadowing the generated entry.

## 3. Nested calls stay bound to host permissions and approvals

Approving a `codemode` script never grants blanket authority to every tool the script might discover. Every `await tools[name](args)` call crosses back to the host, validates arguments against the tool's schema, and runs through `approval.executeNested` in [`tool-approvals.ts`](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/approvals/tool-approvals.ts):

- **Sequential execution**: Calls are chained on a host promise queue even when a script submits `Promise.all(...)`, keeping approval cards ordered and side effects deterministic.
- **Per-call approval context**: Each child receives a derived ID (`<parentToolCallId>/1`, `/2`, ...) and an independent approval request identifying the actual child tool and its captured arguments. Scripts never receive approval handles or host executors.
- **Catalog revocation**: Disabling, reconnecting, or refreshing an MCP server invalidates captured tool handles and grants; updated catalogs enter on the next user turn.
- **Cancellation propagation**: Script abort signals combine with per-tool signals, and unawaited calls are cancelled when the script settles.

When local session tracing is enabled, `executeNested` emits `nested_tool.started` and `nested_tool.completed` events on the host side before returning to QuickJS. That gives operators an ordered per-call history for worker crashes or timeouts, though the local trace recorder remains an asynchronous best-effort log rather than a synchronous write-ahead journal for hard host-process crashes.

## 4. Strict output caps and explicit no-rollback receipts

Truncating large tool output silently creates a subtle failure mode: a model sees the first chunk of a JSON array or log dump and reasons confidently as if it read the entire payload.

In [`output.ts`](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/codemode/output.ts), successful scripts that exceed the 20 KiB / 5,000-token text budget fail by default (`strict_output: true`) without returning partial text. The error reports the retained vs. original byte and token counts alongside a compact `Nested calls: name (status), ...` receipt so the model knows what already ran and can filter or paginate read operations in a follow-up script.

When a caller explicitly wants a bounded preview — for example, after a non-idempotent call or during raw inspection — line 1 can opt in with `// @options: {"strict_output": false}`. Truncated previews lead with a `TRUNCATED` notice, keep whole JSON array elements or complete lines where possible, and keep error text and nested-call summaries separate from the truncated body.

Every failure receipt states the recovery rule explicitly: completed or dispatched tool calls are not rolled back, and no automatic retry is performed. For MCP tools whose external outcome became unknown (for instance, a timeout or disconnect after dispatch), Loop marks that tool so a subsequent call requires fresh human approval rather than silently replaying a grant.

## 5. Trade-offs and local verification

CodeMode trades one extra planning step for lower prompt overhead and tighter context control. On trivial single-tool tasks where only one or two tools exist, writing a short JavaScript wrapper adds latency compared with a direct tool call. Search is also intentionally simple — case-insensitive term weighting without semantic embeddings — and the current adapter does not expose MCP `structuredContent`, persistent script state, or model calls from inside scripts.

Offline unit and integration suites verify discovery quality, output budgeting, cancellation, and nested approval isolation without needing a live model account. From the [Loop repository](https://github.com/JimmyDi/loop/tree/v0.13.0) with Node.js 24+ and pnpm 11:

```bash
pnpm install --frozen-lockfile
pnpm exec vitest run \
  packages/coding-agent/src/core/codemode/catalog.test.ts \
  packages/coding-agent/src/core/codemode/output.test.ts \
  packages/coding-agent/src/core/codemode/tool.test.ts
```

The discovery suite checks 30 synthetic queries across 100 tools, and the script suite verifies nested approval isolation, cancellation of pending calls, strict overflow rejection, and structured preview truncation. See the [Codemode reference](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/docs/codemode.md) for the complete contract.

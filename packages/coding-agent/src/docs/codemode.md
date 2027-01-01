# Codemode

Codemode lets the model discover and call tools from JavaScript, then return selected results instead of every nested response. Coding-agent supplies this capability; the minimal Agent remains unchanged. A run with ready MCP tools or host-provided script tools automatically receives `codemode`, while MCP schemas stay outside the initial model request.

## Minimal usage

Connect an MCP server in Web Settings, wait for it to become ready, and ask Loop to use it. The model sees a service directory in `<mcp_servers>` and submits `codemode({ code })`. Start with a small page of matches. Replace the service ID with the installed service's ID.

```javascript
text(await searchTools("list directory", { namespace: "filesystem", limit: 3, offset: 0 }));
```

Increase `offset` by the page size to continue. Inspect one match in a separate script using its exact returned name. For a large definition, emit only the instructions and fields needed for the next call.

```javascript
const tool = await describeTool("<selected-name>");
text(tool.description);
text(tool.parameters.required ?? []);
text(tool.parameters.properties?.path);
```

After confirming the tool and its arguments, call it by name in a subsequent script.

```javascript
const result = await tools["<selected-name>"]({ path: "<allowed-directory>" });
text(result.content);
```

The model can combine calls, loop over results and emit selected fields. Ordinary tools remain directly available and are also callable through the script. Codemode cannot call itself. The generated entry is absent when there are no ready MCP or host-provided script tools. Loop Desktop supplies a browser tool callable as `tools.browser(args)`. See the [Desktop browser workflow](../../../desktop/README.md#use-the-page-in-chat). A host custom tool named `codemode` conflicts with the generated entry and rejects that run.

## Script API

The `code` argument is raw JavaScript evaluated as an async function body. Top-level `await` and `return` work. Local declarations can shadow the provided `tools` and `console` bindings. Use a distinct variable name when you need to call tools later in the same scope.

| API | Contract |
| --- | --- |
| `await searchTools(query, { limit?, offset?, namespace? })` | Search names, full descriptions, server IDs and top-level parameter names, weighting rare terms more heavily. Use up to 1000 characters or an empty query to browse. Filter by exact server ID or `builtin`. Skip `offset` ranked matches (non-negative safe integer, default 0) and return up to `limit` previews (1–50, default 10). |
| `await describeTool(name)` | Return one tool's name, full description, namespace and complete parameter schema. |
| `await describeNamespace(serverId)` | List every tool preview for one exact namespace. Use scoped search for pagination. |
| `ALL_TOOLS` | Script-local name/description metadata; names are JavaScript identifiers. |
| `await tools[name](args)` | Call with an argument object. MCP tools and built-in tools returning an image resolve to `{ content }` with text/image blocks; other built-in results resolve to text. Failures reject inside the script. |
| `text(value)` / `return value` | Emit a string or JSON value into the final tool result. |
| `image(block)` | Emit a supported base64 image block or data URL; remote URLs are unavailable. |
| `console.log(...)` | Emit text output. |
| `exit()` | End successfully; pending tool calls are cancelled. |

Scripts have no Node globals, filesystem, network, module imports or timers. Discovery helpers do not install or connect servers; they search the run's captured catalog. Nested results enter model context only when emitted. A compact nested-call status summary accompanies output. MCP `structuredContent` is not exposed by the current adapter.

Each preview contains `name`, `namespace` and `description`. Descriptions longer than 64 estimated tokens end with an added ellipsis and carry `descriptionTruncated: true`. Scripts that need the entire text should read `(await describeTool(name)).description`. Large lists and full definitions can still exceed the [output limits](#limits) when emitted together.

An empty page returns `[]`. If the last search missed at offset zero and no nested tool was attempted, the script receipt suggests available namespaces. Guard access to the first match. Unknown names in `describeTool` and uncaught missing tool member errors include up to three nearby identifiers. Argument errors include a bounded field summary with optional fields marked `?`. Use `describeTool` for nested constraints.

## Lifecycle and permissions

Each invocation starts a fresh QuickJS WebAssembly VM in a separate Node worker through the `@earendil-works/pi-codemode` dependency. Distribution builds keep this dependency external so its worker and WASM assets remain available. Runtime store/load writes last only for the current script; there is no persistent script state.

Nested calls use the model runtime's argument validation and the same host approval bridge as ordinary tools. Child approvals identify the actual tool and captured arguments with IDs derived from the parent call and a counter. File and shell checks remain authoritative. MCP Full access, Allow once and exact tool/session grants retain their behavior. Each child has an independent approval context; scripts never receive approval handles or host executors.

Calls execute sequentially even with `Promise.all`. Script lifetime and cancellation combine with tool signals. Disabling, manually reconnecting or refreshing a server invalidates captured tools and grants. Automatic reconnection revokes grants and allows new calls only for unchanged tools. New catalogs enter the next user prompt. Failures become failed tool results, preserving partial text and identifying calls that ran. Earlier effects are never rolled back or automatically replayed. Unawaited calls are cancelled when the script settles, but cancellation cannot guarantee rollback of dispatched external work.

An uncertain MCP result creates a numbered receipt even if the script catches the error. Identical operations stay blocked across scripts for that user input. Use `await verifyMcp(operationNumber, name, args)` with the receipt number and a separate read-only MCP tool. It returns `{ content }` through the same sequential bridge. Emit the relevant evidence. A check counts toward the script limit and the operation's separate verification budget, including when the query succeeds but the evidence remains inconclusive. See [MCP recovery](mcp.md#recovering-from-failures) for time limits, automatic host checks and duplicate protection.

For eligible explicit retries of a failed business call, the minimum waits are 1, 2 and 4 seconds from each failure. A fourth retry is refused. Success clears that failure count. The budget stores only fingerprints, counts and times.

### Waiting for background jobs

Emit the job ID with `text()` as soon as the server returns it. Give each long wait its own script and use the same ID to resume a running job. All calls in a script share one deadline, including time spent in the queue and awaiting approval.

Loop estimates a repeated MCP call from the last successful call to the same tool with the same validated arguments in this script. Object key order does not matter. The measurement includes transport and excludes approval time. The timing cache holds only operation fingerprints and durations. Loop treats tool arguments as opaque and makes no assumptions about field names or units.

To budget for the first call, set a positive integer `mcp_call_budget_ms` in the first line, for example `// @options: {"timeout_ms": 120000, "mcp_call_budget_ms": 45000}`. This sets a minimum estimate for every MCP call in the script. Allow for transport in this value. The option leaves the actual timeouts and tool arguments unchanged. Without a matching measurement or an explicit minimum, the duration is unknown and a first call can still time out.

Before approval and again before dispatch, the remaining script time and MCP call timeout must each exceed the larger of the measured duration and the explicit minimum. If a call cannot fit, Loop reports the estimate and limiting time without dispatching the call or recording an uncertain result for it. Continue in a fresh script with enough time. Earlier submissions remain in effect. Actual durations can vary, so a dispatched call can still be interrupted.

## Limits

- Source: at most 64 KiB.
- Nested calls: at most 64 per invocation.
- VM heap: 256 MiB.
- A `// @options:` line after the first line fails before the script executes.
- Deadline defaults to five minutes, including approvals and tool calls. An optional first line `// @options: {"timeout_ms": 720000}` sets a custom deadline up to 60 minutes. Each MCP call retains its own deadline. For a tool that supports a wait budget, keep that budget below the MCP call deadline and allow additional time in the script for approvals and other calls.
- Text: at most 20 KiB and approximately 5000 tokens by default. The options field `max_output_tokens` can lower the allowance. Successful scripts that exceed the text budget fail by default (`strict_output: true`) without returning partial text; the error reports payload sizes, call status and no-rollback guidance so the script can filter or paginate read operations.
- Emitted images: at most 4 MiB decoded in total; excess images are explicitly omitted.

If strict output overflows with no nested calls, the error includes a paging example. Keep `ALL_TOOLS` inside the script and emit selected matches separately from large schemas. Check the nested call summary before repeating any operation that may have changed external state.

Use `// @options: {"strict_output": false}` (optionally with `max_output_tokens`) when a truncated preview is explicitly wanted — for example, for non-idempotent calls or raw inspection. Truncated previews lead with a `TRUNCATED` notice comparing retained and original bytes/tokens, preserve whole JSON array elements or complete lines where possible, and keep failure and call summaries separate. Omitted text is not saved to a file; emit compact summaries.

[Local traces](trace-events.md) can measure output reduction. The [discovery tests](../core/codemode/catalog.test.ts) check 30 synthetic queries across 100 tools. The [script tests](../core/codemode/tool.test.ts) compare three computed facts against full synthetic results and check estimated output tokens. These offline checks do not measure live model accuracy or billing.

Search uses case-insensitive term matching. Deferred direct declarations, persistent script state, model calls inside scripts and additional MCP exposure settings are not implemented. Scripts and emitted results enter saved tool history; full nested responses are not stored separately.

## Source and tests

[Tool](../core/codemode/tool.ts), [discovery](../core/codemode/catalog.ts), [output](../core/codemode/output.ts), [tests](../core/codemode/tool.test.ts), [approval bridge](../core/approvals/tool-approvals.ts), and [MCP integration](mcp.md).

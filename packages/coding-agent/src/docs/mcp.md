# MCP servers

McpManager owns saved MCP configurations, background discovery, connections and external tool adapters. Web uses one shared manager across its sessions. The minimal Agent remains unchanged.

## Minimal usage

Web users open **Settings → Integrations → MCPs → Add → Add MCP server**. Save a STDIO executable/arguments or Streamable HTTP URL. The form preserves its scroll position while showing the saved configuration’s background connection status, returns to the server list on success and stays open on failure. Back returns to the list while discovery continues. The next prompt can use connected tools.

SDK hosts create a manager, pass it to createAgentSession with `mcpManager`, register a session approval handler, and close the manager after shutting down their sessions. The SDK does not own or dispose a supplied manager. Import McpManager, McpServerConfig and createAgentSession from the public package entry. CLI does not automatically load this configuration.

## Configuration and API

Web stores `<agentDir>/mcp.json` outside projects; LOOP_DATA_DIR changes the root. Version 1 contains a `servers` array. Writes are serialized and atomically replaced with owner-only file mode on POSIX. Values are plaintext on disk, not encrypted; Windows protection follows the account's directory ACL. Missing files mean no servers; malformed files fail without being overwritten. Repair them and restart the manager.

Every server has a unique `id`, display `name`, `enabled` boolean and `transport`:

| Transport | Fields |
| --- | --- |
| `stdio` | `command`, `args: string[]`, `env: {key,value}[]`, `envVars: string[]`, `cwd` |
| `http` | `url`, `bearerTokenEnv`, `headers: {key,value}[]`, `envHeaders: {key,value}[]` |

Both transports accept optional integer `toolTimeoutSeconds` from 1 to 1,860. It defaults to 60 seconds and measures each dispatched tool call. Setup and discovery have separate deadlines. Codemode also has its own script deadline, which defaults to five minutes and supports up to 60 minutes through the script options, including approvals and other calls in the same script. The first applicable deadline ends the call. Codemode tool descriptions include the configured per-call deadline in milliseconds. Keep polling waits shorter to leave time for transport and response processing.

STDIO spawns the command directly without a shell. Arguments are separate entries, without shell splitting or expansion. Working directory is optional; nonempty values must be absolute. An empty directory inherits Loop's launch directory, not the session project. A minimal platform environment is inherited; envVars names are explicitly passed through, and literal env values override them. Starting an enabled STDIO server grants the configured process host access, independently of built-in tool sandbox permissions.

HTTP accepts HTTP/HTTPS URLs without URL userinfo or fragments. bearerTokenEnv names an environment variable used for Authorization. envHeaders maps header keys to environment variable names. References are resolved from Loop's process environment on connection; missing variables fail discovery. Duplicate header names are case-insensitively rejected; a configured bearer reference cannot coexist with an Authorization header. Cross-origin redirects and automatic OAuth are not supported.

Literal env/header values are write-only in list(). Their values are empty and marked `saved: true`. Retain the same key and saved marker with an empty value to preserve it, including when editing STDIO arguments. Remove the row to delete it. New literal values replace old values. Changes to the STDIO command or working directory or to the HTTP URL require re-entering saved values. Command arguments and URLs remain readable configuration fields and should contain no credentials.

| McpManager method | Behavior |
| --- | --- |
| constructor(file) | Schedule asynchronous config loading and discovery |
| list() | Await local config writes, return redacted status snapshots with the count, original names, descriptions and top-level input parameter summaries of tools in the ready catalog |
| save(config, create?) | Persist a validated config. Create rejects duplicate IDs. STDIO setup gets an extended discovery deadline. |
| setEnabled(id, enabled) | Persist enabled state and invalidate changed connections |
| remove(id) | Remove config and invalidate connection |
| retry(id) | Start fresh discovery for an enabled server |
| tools(workspaceRoot) | Snapshot currently ready tools for a host session |
| snapshot(workspaceRoot) | Synchronously capture ready tools and service metadata together; return `{ tools, servers }` |
| close() | Stop discovery, invalidate tools and close connections |

## Lifecycle and errors

Startup and prompt dispatch never await MCP discovery. At most three connections initialize concurrently. Saving an enabled STDIO configuration allows up to 120 seconds for initialization and discovery, including any first-launch package download performed by the configured command. This is a transient setup allowance, not a persisted timeout setting. Startup, re-enabling, list Retry and HTTP saves retain a 15-second overall discovery deadline and a 10-second initialization deadline. Each tools/list request retains its 10-second deadline. Saving an unchanged ready connection preserves it; saving an unchanged failed or pending connection starts a fresh setup attempt. Disabled configurations are saved without connecting. Discovery calls initialize and paginated tools/list only, with a 500-tool cap and repeated-cursor protection. It never invokes business tools to test connectivity. Servers without the tools capability connect with zero tools; resources/prompts are not exposed.

Status is disabled, queued, connecting, refreshing, ready or error. Queued means waiting for a discovery slot or a reconnect delay. Management errors contain stable codes for missing environment variables, missing commands/directories, authentication/access rejection, timeouts, closed connections, invalid catalogs and failed refreshes; raw server errors and stderr are never exposed. After transient HTTP discovery errors or an established connection dropping, the manager makes up to two additional connection attempts after 250 ms and 1 second. During these attempts, `reconnectAttempt` is 1 or 2. Discovery never resends a business call. Authentication errors and invalid configurations require intervention. Retry starts a fresh discovery cycle.

A tools/list_changed notification invalidates the previous tool snapshot and pending approvals/calls, then refreshes the catalog on the existing connection without restarting the server. Each refresh has a 15-second deadline and the same catalog bounds as startup discovery. Notifications during a refresh are coalesced into a subsequent pass; no concurrent catalog swaps occur. The complete latest catalog becomes available on the next user prompt. A failed refresh closes that connection, leaves configuration intact and offers Retry. Disabling, deleting or changing configuration prevents late discovery results from becoming active.

Each user prompt snapshots ready tools before creating its Agent. Newly ready tools join the next prompt. After automatic reconnection, a new call to an unchanged tool can use the replacement connection after a fresh permission check. Configuration edits, manual reconnects and catalog refreshes invalidate captured tools. Ready MCP tools are available through [Codemode](codemode.md), with their full schemas outside initial model declarations. Tool names include a server/tool hash to avoid normalization collisions and fit common provider limits. Nested arguments use model-runtime validation, and MCP calls retain their live connection checks. Results preserve text/images; other content blocks become JSON text. Scripts can filter responses before emitting selected output into model context and saved tool history; raw nested results are not stored separately. Chat shows the outer Codemode call with a compact nested-call status summary. Existing direct-call results retain saved loopDisplayName labels; unresolved legacy names remain internal identifiers. Display labels are not dispatch keys or schemas.

## Call permissions

The system prompt's `<mcp_servers>` section introduces ready services whose tools are not directly declared. Direct-call tools, including `codemode`, have full declarations in the request's `tools` field; the system `<tools>` section repeats only canonical names and `<tool_usage>` contains calling rules. Descriptions and schemas are not duplicated. Each service row includes its ID, display name and codemode access; an optional summary uses the first nonempty line of server instructions returned during initialization, limited to 160 Unicode characters plus an ellipsis. Configuration commands, URLs, environment values and credentials are not used in the summary. Without server instructions, the row contains identity and access information only.

`snapshot(workspaceRoot)` returns exported `McpToolSnapshot` data with ready tools and `McpPromptServer` rows captured together. Each row has `id`, `name`, optional `instructions` and exact `toolNames`; it contains no connection configuration. The session uses the same snapshot for the script catalog and prompt summaries. Connecting, failed, disabled and zero-tool servers are omitted. Disablement or catalog changes affect the next user prompt; tool continuations keep the original directory and script catalog, while execution checks reject invalidated calls. `searchTools` and `describeNamespace` discover metadata inside scripts; `describeTool` returns a selected schema when needed. MCP schemas enter the context budget only when emitted into model history. General tools remain directly declared. See [prompt structure](context-files.md#prompt-structure) and [Codemode lifecycle and limits](codemode.md#lifecycle-and-permissions).

MCP calls use the same live session permission preset as built-in tools. Full access normally allows calls without confirmation. Read only and Workspace write require approval unless the exact tool has a live-session grant. A failed call does not add an approval requirement. Disabling a server makes its tools unavailable.

The session preset controls call authorization, not the external server's filesystem or network scope. Server read-only/destructive declarations never bypass approval or constrain the server. Connection setup and discovery remain independent of call authorization; starting an enabled STDIO process still gives that program host-user access.

Legacy approvalMode, toolPolicies and trustedReadOnlyTools fields are ignored when reading configuration and omitted on the next configuration write. All enabled tools inherit session permissions, including tools added later. There is no per-tool disable control; disable the server to remove its tools.

MCP approval cards offer Allow once, Deny, and **Allow this tool for this session**. The last submits `allowed-session` only when the host-created request advertises `allowSession`. It covers that exact tool with any arguments, rather than the entire server. Other operations reject this decision. Interactive terminal adapters offer `/approve-session REQUEST_ID` for the same eligible requests; CLI still does not automatically load MCP configuration.

Temporary grants live only in the owning AgentSession's memory and never in shared McpManager state or session files. They survive subsequent prompts and UI reconnects to the same live session, but not session disposal, reopening in a replacement instance, or a Loop restart. Grants bind the server's unique catalog lifetime and exact tool name. Connection configuration changes, disablement, deletion, connection replacement and catalog refresh revoke that lifetime and cancel pending calls. A display-name-only change preserves it. Stable configuration continues to use the same lifetime across prompts. Catalog refresh conservatively revokes all grants for that server.

Before dispatch, core checks the live session's Full access state, then consults exact tool/session grants or asks. Missing handlers, denial, timeout and cancellation prevent calls that require approval. Approval binds the actual sequential call ID, arguments and tool identity; configuration and cancellation are rechecked after waiting. Automatic decisions emit paired approval events with optional result.source of session-grant or full-access. Authentication failures and server refusals remain failures regardless of session permissions. Business calls use the configured deadline and are never replayed automatically. Loop sends MCP cancellation for in-flight calls when the caller stops waiting or the deadline expires. The server controls whether its underlying operation stops. Recognized output directory and Media asset path errors receive recovery guidance. Recognized Graph MCP authorization errors distinguish sign-in failures before dispatch from authorization rejected by Graph. Graph read failures can report a numeric HTTP status or an unreadable response. Other server errors and interrupted calls use generic diagnostics. Raw server error text is not forwarded.

## Recovering from failures

A lost reply can leave a change in effect. For example, after a send times out, check Sent Items for the exact message. A missing item may reflect delayed indexing. Stop checking once there is reliable evidence. If the outcome remains unclear, report the uncertainty, leave that operation paused and continue independent work. Full access still applies. A status check in a restricted session needs the ordinary permission for the selected tool.

Within one user input, [Codemode](codemode.md#lifecycle-and-permissions) blocks the same uncertain tool and normalized arguments across scripts. A receipt gives the operation number for `await verifyMcp(operationNumber, name, args)`. The model selects a suitable read-only tool and evaluates its result. Loop rejects the original tool, declared writes and known business operations as checks. Annotations alone never authorize an automatic call. Generic checks cannot release a blocked write. Loop cannot infer every equivalent call with different arguments or prove that an arbitrary tool is read-only.

Each operation allows one check and up to three further checks with 1, 2 and 4 seconds of backoff. The 60-second budget starts at the uncertain result and includes model time, approvals and in-flight checks. Earlier tool or script deadlines still apply. Three consecutive identical successful but inconclusive responses stop verification early. Cancellation, denial and permanent check failures also stop verification. The same check through the ordinary tool bridge stays associated with its recovery budget. Web and interactive terminal consumers receive [progress events](events.md). Recovery state is in-memory and ends with the tool snapshot. New user inputs, reconstructed prompts and restarts have no durable duplicate protection.

### Host verification

SDK hosts can pass a `McpRecoveryResolver` as the third argument to `new McpManager(file, undefined, resolve)`. It receives `serverId`, native `toolName` and a copy of validated `args`. Return `undefined` for unrecognized calls. No provider-specific mappings ship by default. [Wait budget checks](codemode.md#waiting-for-background-jobs) apply without a resolver.

For a known read-only call such as polling an existing job, an SDK host can return `{ readOnly: true }` from `McpRecoveryResolver` after checking the server identity, tool contract and validated arguments. A lost reply then permits an explicit retry with ordinary permissions and the [Codemode backoff limits](codemode.md#lifecycle-and-permissions). Loop never retries the read automatically. Declared writes retain duplicate protection even if a host returns this flag. Tool names and server hints alone cannot enable this behavior. A read already used to verify an uncertain change remains subject to that change's verification limits.

For a known business operation, provide a stable, nonempty `operationId` scoped to the server, a different read-only tool's native `toolName` on that server, its `args` and a synchronous `classify(content)` function. Only supply this mapping when the host knows the tool contract and can verify the exact target.

After an uncertain result Loop runs the mapped check through the same validation, permissions, catalog lifetime and script call limit. It retries transient check failures and `inconclusive` results within the budget. Return `confirmed` for authoritative evidence of success or `not_applied` for definitive non-execution. Only the latter permits a new explicit attempt. A successful business ID also blocks equivalent calls across tool names. The original call still rejects if its payload was lost, with the verification outcome in the receipt. Loop never fabricates a success payload. HTTP 404 on an established MCP session triggers connection recovery while the dispatched operation remains uncertain.

## Limits and related source

This feature supports MCP tools over STDIO and Streamable HTTP only. It does not install packages, perform OAuth, expose MCP resources/prompts, load skills or install plugin bundles. Server availability does not prove its tools are safe; call authorization follows the [approval contract](approvals.md) and session permissions.

Source and colocated tests: [manager](../core/mcp/mcp-manager.ts), [connections](../core/mcp/connection.ts), [configuration](../core/mcp/config-store.ts), [tool adapters](../core/mcp/mcp-tools.ts), [session integration](../core/agent-session.test.ts). See [context budget](context-budget.md).

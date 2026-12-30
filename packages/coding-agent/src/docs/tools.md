# Coding Tools

Coding sessions enable read, search, bash, edit, and write by default. These local tools use the [Agent tool contract](../../../agent/src/docs/tools.md); Agent owns validation, sequential execution, and results returned to the model.

With [knowledge sources linked to the task](knowledge.md), sessions using the default tools or including `read` also expose `knowledge_list`, `knowledge_outline`, `knowledge_search` and `knowledge_read` at the next prompt.

## Select tools

```bash
pnpm run coding-agent --tools read --print "Summarize package.json."
pnpm run coding-agent --tools "" --print "Explain an agent loop."
```

SDK callers use `createAgentSession({ tools: ["read"] })` or `tools: []`. Duplicate names are removed; unknown names reject. The SDK session factory accepts built-in names, not arbitrary tool objects. For lower-level Agent consumers, `createReadTool(cwd)`, `createSearchTool(cwd)`, `createBashTool(cwd)`, `createEditTool(cwd)`, and `createWriteTool(cwd)` are public exports.

## Tool arguments

| Tool | Parameters | Result |
| --- | --- | --- |
| `read` | Required `path`. Optional `entry` for an exact ZIP member or DOCX image name, and positive integer `offset` and `limit` for text. | UTF-8 text, Word body text and tables, a ZIP listing, or image content. Text offsets are 1-based. |
| `search` | Required `query`; optional `path`, `glob`, `regex`, and `limit`. | Status and matching lines with workspace-relative paths and 1-based line numbers. |
| `bash` | Required `command`. Optional `timeout` in seconds, at least 0.01. Optional `login` boolean for host commands, default false. Optional `sandbox_permissions` accepts use_default or require_escalated, with nonempty `justification` required for escalation. | Combined stdout/stderr, or an error containing failure output. |
| `edit` | Required `path` and non-empty `edits: [{ oldText, newText }]`; optional `justification` (1–240 characters) for the approval explanation. | Applies unique, non-overlapping exact replacements. |
| `write` | Required `path` and `content`; optional `justification` (1–240 characters) for the approval explanation. | Creates or replaces a file, creating parent directories. |

When a write or edit needs approval, the model is instructed to supply a brief justification in the user's language. It is shown as plain text, with a policy-generated reason when omitted. It cannot change the permission preset or authorize execution; no extra model call is made to summarize it. Bash escalation already requires a justification and uses it as the approval explanation.

Every edit matches against the original file. An absent or repeated `oldText`, overlapping matches, or an empty `oldText` fails. Mutations to the same canonical path are serialized within this process, including dangling symlink aliases. A waiting approval holds that path until it settles. Operations queued behind it can cancel immediately without executing later; active mutations still finish cleanup before releasing their slot.

## Search workspace text

Call `search({ query: "startSession", path: "packages", glob: "*.ts" })` to find literal text in TypeScript files. Omit `path` to search from the workspace root; set `regex: true` for a ripgrep regular expression. Directory traversal skips hidden, ignored and binary files, does not follow nested symlinks, and skips files over 4 MiB. Workspace-relative explicit paths must resolve inside the workspace. Search is a read-only tool available in Plan mode. It invokes the bundled platform executable with fixed search arguments and does not invoke a shell.

The result is JSON with `status` and a `matches` array of `{ path, line, text }`. `complete` with an empty array means no matches. `limit_reached` means a result count or output size limit was reached; `timed_out` returns the matches read before the five-second execution deadline. Search defaults to 100 matching lines and accepts a smaller `limit`. Previews show up to 400 characters plus a truncation note. Narrow the path or glob to inspect more matches. A missing platform binary or an invalid expression becomes a tool error. Desktop includes the binary in the installer; npm installs the platform binary through optional dependencies.

## Read attachments and archives

- Call `read({ path: "report.docx" })` to extract the document body in order, including heading styles and table rows. The result lists supported embedded images. Read one with `read({ path: "report.docx", entry: "word/media/image1.png" })`. Legacy `.doc` files, encrypted documents, and Word layout rendering are unsupported.
- Call `read({ path: "project.zip" })` to list entries and uncompressed sizes. Pass an exact name such as `entry: "docs/README.md"` to read a UTF-8 text or image entry. Read uses the archive directly without creating files. ZIPs with more than 10,000 entries and encrypted, ambiguous, or special-file entries cannot be read. Text entries and the DOCX body XML are capped at 8 MiB before decoding.
- PNG, JPEG, WebP, and GIF files and entries return an image result, capped at 3 MiB. Managed sessions with a text-only model get a tool error. Other binary formats, including PDFs, require a separate parser.

## Output limits

Text returned to the model is limited to 2,000 lines and about 50 KiB before annotations. Read keeps the beginning and directs the model to use offset/limit for more. Bash keeps the tail; truncated output includes a temporary full-output file path. The host can inspect and remove retained output files.

Bash has no per-call description parameter. The Web UI displays the actual command as **Bash · pnpm exec vitest run**, updating as command arguments stream in. Batch headings are composed separately by the frontend from tool names and require no model output; they remain visible below any model-authored phase update. The static tool description still documents its capability for the model.

Bash runs in the session cwd with no interactive stdin. Restricted execution uses a filtered environment and blocks networking; full access inherits the host environment. A nonzero exit or timeout becomes a tool error, which Agent passes back to the model. Without a timeout, no command duration limit is added. Sandbox preparation has its own bounded probe. On macOS, repeated read-only calls can reuse a recent successful probe for the same profile.

## Bash environment and timeouts

By default, Bash skips login profiles and interactive startup files. Host commands inherit the environment of the running Loop process. A desktop launch can have different exports from a terminal launch.

When a command depends on login exports such as proxy settings or a toolchain path, pass `login: true` with full access or an approved one-call escalation. This runs startup code with host permissions. Restricted execution rejects the option. Loop starts a non-interactive login shell using the absolute `SHELL` path, falling back to the account shell and then Bash when unset. The shell must support POSIX-style `-lc` and argument forwarding. Loop restores the workspace directory and executes the command in Bash. Only exported variables carry over. Interactive-only configuration may still be absent.

The time limit covers startup and the entire command, including pipelines and dependent steps. Timeout errors report the limit, effective access and any captured output. A command may already have changed files or external state. Inspect those effects before retrying. Longer limits can help when progress is visible. A timeout alone cannot establish why the work stalled or whether an operation was denied.

Keep progress and errors visible. Loop already retains the output tail. Quiet flags can suppress warnings and pipeline filters may buffer output until the producer exits. Loop cannot recover bytes that never reached its output streams. Run dependent checks after a successful result so their exit status cannot mask an earlier failure.

## Cancellation and access

The tools check the Agent signal. Bash terminates its process group on cancellation/timeout and escalates to SIGKILL; detached background jobs are unsupported. File writes already underway may complete before cancellation is observed and are not rolled back.

Relative paths resolve from cwd; absolute and home-relative paths are accepted subject to the effective [permission preset](permissions.md). Managed sessions and standalone mutating tool factories default to read-only. Select workspace-write explicitly to allow ordinary workspace mutations. Managed write/edit calls can request [approval](approvals.md) for one exact file change outside the preset; protected storage remains denied. Standalone factories have no session approval context. File tools use atomic regular-file replacement, preserving mode bits but not hard-link identity or extended metadata. Reads remain unconfined.

Bash applies an operating-system sandbox on macOS/Linux by default. An explicit require_escalated request asks for one unsandboxed command with host filesystem, network and environment access before dispatch. It never retries a failed command automatically. A full-access session already bypasses these restrictions. Missing or rejecting handlers, timeout and cancellation prevent dispatch. Web and interactive CLI provide approval controls; SDK hosts register a session handler and submit decisions. A model request for escalation does not itself authorize execution.

## Source

[Tool registry](../core/tools/index.ts), [read.ts](../core/tools/read.ts), [search.ts](../core/tools/search.ts), [bash.ts](../core/tools/bash.ts), [edit.ts](../core/tools/edit.ts), [write.ts](../core/tools/write.ts), and [truncate.ts](../core/tools/truncate.ts). Each built-in tool has a colocated test.

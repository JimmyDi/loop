# Changelog

Notable changes across Agent, coding-agent, and Web UI are recorded here. Pending changes accumulate under Unreleased at the top, followed by releases in reverse chronological order; release preparation groups pending entries by version and date. See [Contributing](CONTRIBUTING.md#changelog) for the maintenance workflow.

## [Unreleased]

### Breaking Changes

- Coding-agent and Web UI apply normal session permissions after uncertain MCP results, including Full access. Remove `trustedReadOnlyTools` from server settings and stop relying on a second approval to prevent duplicate changes. Check the [MCP recovery guidance](packages/coding-agent/src/docs/mcp.md#recovering-from-failures) before repeating an operation.
- Coding-agent Codemode now returns short description previews from `searchTools` and `describeNamespace` to reduce output overflows. When `descriptionTruncated` is true, use `(await describeTool(name)).description` for the full text. Search still matches full descriptions and now accepts `offset` for pagination.

### Added

- CLI, Web and Desktop support opt-in anonymous run summaries. Web and Desktop also report provider save outcomes. Configured websites offer a separate per-tab choice for anonymous page and download summaries under Privacy Policy. Both features default to off.
- Website deploys exclusively to the Cloudflare website Worker on matching pushes to `main`, successful releases and manual runs from `main`. Configure the `website` environment before enabling [Cloudflare deployment](website/README.md#cloudflare-deployment).
- Coding-agent, local Web and Desktop keep redacted knowledge import and voice failure reports in daily JSONL files for up to seven days with no record count limit. A background worker handles diagnostic files and recovers interrupted tasks from temporary checkpoints. Successful and cancelled attempts stay in memory. Expanded reports, copies and exports include available exception chains, stack locations, memory and disk samples, PDF and OCR timings, and linked voice downloads with network timings and retries. In Voice settings, the Retry icon beside Install components refreshes a failed status check or retries a failed download. The import dialog shows a brief error for each failed file. Expand its row to copy the report or retry that file. When a report expires or is cleared, the row still expands to a copyable summary with retry guidance. In Settings → Diagnostics, scroll through records and expanded reports while the toolbar, filters and match count stay visible. When no records match, the diagnostics icon and message appear centered in the full records area. The Copy button in the upper-right corner copies the plain text and shows a checkmark and Copied for three seconds. Clipboard errors appear on the same button without repeating the report. Export downloads all matching records in one JSONL file without a fixed size limit. The Knowledge list, search and page totals omit documents with failed indexes. Retry indexing from the import dialog to reuse the stored document. The Clear all dialog warns that hidden records will also be deleted and lets you retry if clearing fails. Clearing diagnostics invalidates open reports.
- Desktop and local Web UI let you open project files, enter URLs and search Google above the side panel cards. Desktop adds an editable address bar, local history suggestions and history controls in Settings → Browser, plus shortcuts for new tabs and switching views.
- Coding-agent retries transient MCP connection failures twice and blocks duplicate uncertain operations across scripts for the same input. Codemode bounds status checks separately. SDK hosts can provide automatic verification and mark known read-only calls for explicit retries after a lost reply. Web UI shows reconnect attempts. Web UI and interactive CLI show verification progress.
- Desktop and local Web UI show a read-only pairing URL next to the Remote Access QR code with a button to copy the full invitation.

### Changed

- Web UI and Desktop fit more categories in the Settings sidebar and use a thinner scrollbar in short windows.
- Web UI loads the conversation navigation rail separately so chat messages can appear before navigation finishes loading.
- Web UI and Desktop start project folders collapsed and load chat lists on expansion. Reloading restores saved folder choices and keeps pins and the macOS Dock unread count available. Coding-agent adds optional `pinned` and `pinned-or-unread` filters to `SessionManager.list`.
- Coding-agent now asks the model to link product, website, organization and resource names inline in final answers when a reliable public URL is available.
- Web UI loads translations for Remote Access, MCP, browser search and browsing history with their respective views to reduce the initial chat download.
- Web UI gives chats the full width in drawer mode and keeps the Settings and Feedback menu below the scrolling session list. Escape closes the menu before the drawer. Keyboard focus follows the drawer across window sizes and returns to the folder button on close. Closing Settings after narrowing the window leaves the drawer closed.

### Fixed

- Coding-agent checks the remaining Codemode script time and tool timeout before dispatching MCP calls. It estimates repeated calls from their last successful duration in the script and accepts an optional `mcp_call_budget_ms` minimum for all MCP calls, including the first.
- Desktop opens web links that request a new window in the current side panel tab when clicked.
- Desktop browser tabs fit wide pages to narrow side panels down to 20% scale, including when opened in the background. Resizing preserves responsive layouts and explicit page zoom.
- Desktop starts without launching a separate Loop Web server or opening the system browser.
- Web UI shows a single **Working for** timer when a prompt triggers automatic context compaction.
- Coding-agent includes large completed tool batches in automatic compaction when the latest turn reaches the threshold, avoiding repeat compaction after a restart.
- Web UI preserves the reading position when scrolling during generation, even if a reply update arrives before the browser reports the scroll.
- Desktop and Web UI show one disabled Connect Tunnel button while connecting. Disconnect Tunnel becomes available after connection.
- Coding-agent splits large automatic and manual summaries, retries a provider OTHER stop with smaller fragments and lets manual compaction recover with labeled local excerpts after a timeout or a second OTHER stop. Each summary request gets two minutes within a ten-minute overall limit. Automatic compaction skips optional retries after a timeout, including transport timeouts reported as `ETIMEDOUT`. Manual compaction can include completed tool batches in a single turn. Web UI shows the estimated input budget, recovery options and a notice when automatic compaction fails but the prompt can continue.
- Desktop and Web UI keep valid pairing links through brief status failures and use the latest invitation opened in the same tab. If sign-in loses the invitation, the phone can accept a full pairing URL for the current tunnel without another redirect. Device removal stays available during QR generation, and stalled management requests time out after 30 seconds.
- Desktop and Web UI offer **Retry disconnect** when saving the reconnect preference fails. Loop retries a pending disconnect on shutdown.
- Desktop restores Remote Access controls for disconnecting tunnels, pairing devices and removing expired devices.
- Web UI and Desktop reuse complete matches when refining file searches and preserve filename ranking when lowercasing changes directory name length.
- Web UI hides network error details during model retries and after interruptions. Each attempt gets its own Wi-Fi row, with a left-to-right highlight on the active retry.

## [0.14.0] - 2026-12-25

### Added

- Coding-agent SDK and local Web UI: Knowledge 1.1.0 adds optional local Chinese and English OCR through `KnowledgeOcr`. Install optional OCR in Step 2 of Settings → Knowledge to recognize scanned PDF pages during import, scroll through per-file results five rows at a time in the Processing dialog and see OCR page progress or errors beside each filename. The results summarize successful and failed imports. Cancelling an active import removes all documents added by that batch. Engine upgrades reuse verified search models and preserve existing vectors. New PDF imports retain a local original, group text by layout and index each page separately. Reimport older PDFs to preview original pages locally in the citation panel. Knowledge tools use extracted text and local OCR results for PDF questions.
- Coding-agent and local Web UI: import PDF, DOCX, XLSX and PPTX files up to 1 GiB into Knowledge. Extracted text, notes and UTF-8 uploads support up to 20 MiB each. Search by name and sort by creation time. In the Web UI, New and Upload stay disabled until both local search models are ready. When setup is required, the empty library centers a book icon and setup instructions below the table header. Hovering anywhere on either disabled button points to **Set up** in the top right. Existing documents remain available to manage. Add requires all selected documents to be ready, then opens a new task with those sources and uses the active project when accessible. Knowledge shows file type icons beside document names. The virtualized table shows 50 documents per page, with bottom-right navigation and progress updates for pending documents on the current page. On wide layouts, drag the Knowledge header dividers to resize columns. Loop remembers these widths separately from Artifacts. The SDK adds cursor pagination and batch status queries. Copy local links silently. Knowledge chips show a book icon before the filename and move from the composer to a read-only row above the sent message and remain visible when reopening the chat. The task retains search access for follow-up questions. Agents can list task sources, inspect PDF bookmarks and document outlines, scope searches to one document, and read inclusive page, slide or line ranges. Knowledge tools supply structured citations with stable document IDs and inclusive ranges. Chat loads citation controls on demand. PDF citation chips show physical page numbers when available. Adjacent citations to the same document share one chip and one copied source link per claim. Disjoint passages remain separately selectable in the side panel. Local session traces report search timings, candidate and hit counts and result size. Hover or focus a chip to preview the highlighted excerpt with a localized line number or range. Click a citation in a local reply to highlight the cited lines or Word paragraphs in the side panel, even after a rename or when filenames match. Choose **Set up** to inspect and install both search models in Settings → Knowledge. A red exclamation mark beside the setup link indicates missing models or a failed installation. Step 1 shows a red icon and error message beside the controls only on failure. The model rings show download progress. Loop verifies the models and reuses the shared ONNX Runtime. Repair checks files and tests both models locally so a network outage leaves a working installation usable. Settings and the SDK can remove all local Knowledge model versions and partial downloads while keeping documents, task access, indexes and the shared runtime. Semantic search resumes interrupted indexing, uses sqlite-vec for local cosine distance calculations on existing vectors and returns source locations.
- Local Web UI and Desktop: standalone document and media links show file cards with default and alternate apps, Show in folder and Download a copy. Click an Office, OpenDocument, Apple productivity, RTF or PDF link or its card filename to open it in the system default app.
- Coding-agent: fail overflowing Codemode scripts by default (`strict_output: true`, omitting partial text; set `strict_output: false` in `@options` for a truncated preview) and inspect nested response sizes, retained ratios and consecutive script failures in local traces.

### Changed

- Loop software and documentation now use the [Apache License 2.0](LICENSE).

- Desktop: packaged builds check for updates in the background and show a download button beside Settings. Click it to download the offered version, track progress on the ring and install when idle.
- Agent and Coding-agent: update `pi-ai` and `pi-codemode` to 1.10.0, refreshing the model catalog and rejecting Codemode option headers after the first line.
- Coding-agent and Web UI: Voice reuses a verified, platform-specific ONNX Runtime across installations. The engine download size excludes cached runtime files. After installation, Settings → Voice offers **Verify and repair** beside **Uninstall** to check all components and reuse valid files. Uninstalling Voice leaves the shared runtime available. Voice and Knowledge restrict redirects to destinations approved for each download source. They retry temporary failures up to twice, resume partial files and allow downloads to continue past one hour while making progress. Settings distinguishes timeouts, missing assets, insufficient space and verification failures.
- Desktop development: native builds keep the current window open. Confirm a restart to apply the update now, or cancel and apply it on the next launch. Restart is also available in Settings → General, and backend updates still apply automatically when idle.

- Coding-agent: rank Codemode tools by identifier terms and parameter names, suggest namespaces on misses, and include nearby names or parameter summaries in script errors.

- Web UI and Desktop: highlight the selected panel tab with a rounded gray background and separate muted inactive tabs with short vertical dividers.
- Desktop: keep the browser address bar loading indicator visible for at least 300 ms, then fill and fade it out so quick page loads are easier to see.

### Fixed

- Web UI and Desktop: archive or restore idle chats while other chats in the same project are running or awaiting approval.
- Coding-agent and Web UI: scanned PDF imports use local OCR to verify detached punctuation and recheck uncertain characters at two scales. Reimport previously scanned documents to update their text. Knowledge search combines overlapping passages from the same document into one complete preview and citation while preserving separate evidence across gaps.

- Web UI and Desktop: keep a 4px gap between sidebar shortcuts so hover and selection highlights stay separate.
- Coding-agent and Web UI: long tool runs can now summarize completed batches and continue without another user message. If the request still exceeds the context limit, the chat shows recovery guidance.
- Coding-agent: Bash timeouts now show the time limit, execution environment and available output. Host commands can opt into login shell exports with `login: true`. The agent receives guidance to check partial results before retrying and require evidence before reporting a permission denial.
- Web UI and Desktop: opening Settings keeps the workspace visible without a full-screen loading flash. The panel and backdrop transition together and respect reduced motion.
- Coding-agent: the native Voice build downloads Sherpa dependencies directly, retries transient archive failures and identifies the failed archive and host in build errors.
- Desktop: suppress macOS verification code AutoFill suggestions in the chat composer.
- Web UI and Desktop: keep the message list at its current reading position when the server reconnects to the same saved conversation.
- Coding-agent: retry temporary connection, socket, DNS and timeout failures across providers, including `ERR_CONNECTION_CLOSED` and stream interruptions reported without an error code. Loop checks nested transport errors and diagnostics after partial output. Explicit cancellation and access restrictions stop retries.

- Coding-agent: flag truncated Codemode output before the data, report retained sizes and preserve complete lines or JSON array elements where possible.

## [0.13.0] - 2026-12-19

### Added

- Coding-agent, local Web UI and Desktop: assistant replies can link files and folders across projects. Open files in reusable panel tabs, jump to linked lines and reveal directories in the system file manager without an approval prompt. The preview header groups the filename and ellipsis in a compact pill. The ellipsis reveals the full path and stays highlighted while it is open. Linked text previews wrap by default, with a toggle beside the path for horizontal scrolling. The preview toolbar copies the full source across all pages and shows a check mark for three seconds. Linked Markdown files open rendered with horizontally scrolling code blocks. The wrap toggle is disabled in rendered view and remembers the source view setting. Line links open at the highlighted source line. Previews highlight larger YAML and JSON files and hosts entries. Missing links show the resolved path and working directory guidance.

- Coding-agent: hosts can ask a session question with `requestUserInput`.
- Web UI and Desktop: authorized browser actions use the session permission policy without separate submission questions. Browser tools support optional duplicate protection and receipt checks. Detected sign-in, verification and access restrictions stop the task with an explanation. The Sandbox Desktop toolbar shows local frame rate and recent browser timing on demand.

- Release workflows: optionally mirror main, version tags and release notes to Gitee with links to GitHub Releases. Automatic and manual syncs skip build artifacts.
- Coding-agent and Desktop: search workspace text with bundled ripgrep, ignore build and dependency paths covered by repository rules, and return bounded results without a system ripgrep install.

### Changed

- Web UI and Desktop: restore 4px spacing between sidebar section headings on wide screens.

- Desktop development: restart the backend after tasks and saves finish without forcing a page reload or flashing sidebar and retry errors during brief planned reconnects, compile Rust changes in the background, and keep the current app running on build failure. The Updating pill and the reconnect prompt no longer appear together. Retry returns after 10 seconds if the chat is still disconnected. Developers can inspect failures or confirm stopping tasks to update immediately. New Chat stays clear of update notices.

- Desktop: browser tabs show a blue loading indicator behind the URL, with estimated progress on macOS. Opening tabs no longer waits for earlier page status reads.

- Desktop: send the current device time zone when creating and operating a Sandbox Desktop. Updated sandbox workers apply it to the desktop clock and newly opened pages.
- Web UI and Desktop: fit the Sandbox Desktop to the panel by default, with a compact icon toolbar for control handoff, fullscreen and fixed 1280 × 800 sizing. Use the status badge to take or return control. Hover or focus to see status and action labels. The session header aligns the browser and panel icons. The connected viewer synchronizes the desktop and toolbar theme and retries display changes when another controller is busy. Adaptive sizing requires updated sandbox API and desktop images.

- Web UI and Website: update the Markdown parser to marked 18.4.1.
- Coding-agent: reduce startup latency for repeated read-only Bash calls on macOS by reusing a recent successful sandbox probe for the same profile.

### Fixed

- Coding-agent: retry transient network errors reported in failed model responses across providers without rerunning completed tools.

- Desktop: reject obscured click targets and stale sandbox pointer requests after navigation or a tab change. Check field values after editing.

- Desktop: keep Sandbox Desktop tied to its workspace or chat, report connection failures by stage, verify interrupted navigation without replaying it and stop stale reads when the tab or site changes.
- Web UI and Desktop: limit adaptive desktop pixel count, reduce read-only viewer traffic, reuse viewer scripts and flush streamed drafts when animation frames are delayed.

- Website: accept blank lines in blog frontmatter so articles still build after formatting with Biome 2.6.9.
- Coding-agent: require one-time approval before calling the same MCP tool again after an unknown external outcome, even in Full access.
- Coding-agent: distinguish Graph MCP sign-in failures before dispatch from authorization rejected by Microsoft Graph using safe structured error codes. Graph read failures also show safe HTTP status or response validation messages.

- Desktop release workflow: recognize the shared Web terminal bridge when verifying the npm bundle.
- Desktop: parse HTML form actions with standard `new URL(...)` fallback instead of `URL.parse(...)` so built-in browser snapshots, control lookups, and form input fills work on pages or WebKit environments without `URL.parse`.

## [0.12.0] - 2026-12-13

### Added

- Coding-agent, Web, and Desktop: configure per-schedule execution timeouts via `timeoutMinutes` (1–240 minutes, default 60 minutes) in Automation task settings, CLI, and SDK, and propagate explicit cancellation reasons through `Agent.abort()` and `AgentSession.abort()`.

- Desktop and Web: add Sandbox Desktop (`sandbox`) browser mode backed by Loop Sandbox persistent Echo computers, with per-project desktop reuse, a `Desktop` badge on active session items, a chat header computer icon that lazily opens the side-panel live read-only noVNC stream, and one-click control takeover/release.

- Desktop development: run Loop Dev alongside the installed app with `pnpm desktop:dev --side-by-side` and a separate local data directory.

- Desktop: open an interactive Terminal tab from a project chat’s side panel. The shell starts in that project folder and stays available while switching tabs or chats.

- Web and Desktop: open Changes from the session side panel to filter staged, unstaged, and untracked Git changes and view read-only diffs with line numbers, syntax colors, and line-count summaries and a resizable changed-file tree with status badges. Use the scope menu to filter working changes, browse recent commits, compare the branch, or open associated GitHub pull requests. The panel loads when its tab opens.

- Desktop: choose **Loop → About Loop** in the macOS menu bar to view the running app version and Loop icon.

- Web and Desktop: enable the send shortcut in Settings → General to send with Command + Return on macOS or Ctrl + Enter on other platforms. Enter inserts a new line when the option is on. The option is off by default.

- Web and Desktop: right-click a side-panel tab to close it, close other tabs, close tabs to its right, or close all tabs. When only one tab remains, its menu enables only Close.

- Web and Desktop: open the session side panel to browse project files and preview text, code, images, and supported audio and video. The resizable panel provides directory paging, keyboard navigation, ranked file search, breadcrumbs, and line wrapping.

- Web and Desktop: use the Artifacts icon in the chat header to open a table of registered files with resizable columns. Select one or more files to download, delete, or add them to a new chat from the header toolbar. File rows offer previews, the Add to task shortcut, and a menu for opening the folder, adding the file, or deleting the saved copy. The same icon reopens the panel when it contains only artifact tabs.

- Web and Desktop: reorder sidebar projects by dragging a project heading with a mouse or pen, with a blue insertion marker and title preview, or by pressing Alt+Up or Alt+Down. Dragging near either edge of Projects scrolls the list, with a small amount of space above the first drop position. The order is saved locally across reloads.

- Desktop: zoom the current WebView tab to reveal clipped page controls without reloading.

- Desktop: click visible page controls by position in a verified screenshot, including controls inside Shadow DOM, with optional screenshot color targeting and a matching-pixel check on macOS.

- Desktop: require the built-in WebView for a browser run and report when it is unavailable instead of falling back to Chromium.

- Desktop: let Codemode scripts handle unmet browser text and control waits with `onTimeout: "return"` and inspect the latest page text or an empty control list before continuing.

- Desktop: capture the visible browser viewport for visual inspection in macOS WebView and Chromium, including canvas previews.

- Desktop: hover over page elements to reveal controls in the macOS WebView and Chromium browser modes.

- Desktop: find unlabeled browser controls by an observed CSS selector and click them after scrolling them into view.

- Coding-agent, Web, and Desktop: configure a tool call timeout of up to 31 minutes per MCP server. Codemode scripts can request up to 60 minutes for long-running workflows. The default timeouts remain 60 seconds per MCP call and five minutes per script.

### Changed

- Web and Desktop: show a clock icon with a queued tooltip instead of a spinner for queued scheduled runs in the sidebar, and wake queued runs immediately when their project becomes idle.

- Website: add a responsive cover to the browser tool article and its listing card in both languages.

- Web and Desktop: use a stacked-document icon for Artifacts in the sidebar.

### Fixed

- Desktop: update the Windows MCP subprocess dependency to address a command-injection vulnerability in cross-spawn.

- Website: align the homepage preview border with the captured desktop window corners across screen sizes.

- Desktop: close idle Sandbox Desktop sessions after five minutes, clear stale sessions when their sandbox becomes unavailable, and clear idle sessions when switching browser mode or sandbox server.

- Desktop: automatically restart and rebind idle-stopped Sandbox Desktop containers on subsequent browser operations, control takeover, and stream reconnects instead of failing with `Running desktop required`, reject mid-run `requireWebView: true` switches once a run already uses Sandbox Desktop, support screenshot color targeting with optional `minX`/`maxX`/`minY`/`maxY` bounds in macOS WebView, Sandbox Desktop, and Chromium, and raise browser `setFiles`/`dropFiles` upload support to 32 MiB.

- Web and Desktop: eliminate redundant `inspect` round-trips before Sandbox Desktop page script evaluations, apply exponential polling backoff (200 ms to 1000 ms) to repeated browser observation waits such as `waitForText`, and clarify `waitForText` guidance in the browser tool description.

- Web and Desktop: return the recorded `timedOut: true` payload from `snapshot(waitForText)` and `find(wait: true)` when `onTimeout: "return"` is set and a poll exhausts the observation deadline, and use a distinct warning icon for interrupted scheduled runs instead of pause bars.

- Web and Desktop: prevent a horizontal scrollbar across the chat timeline when messages exceed the available width.

- Desktop: match the area below the last terminal row to the terminal background.

- Desktop development: retry browser script hot reload when Windows briefly locks the existing bundle.

- Web and Desktop: start single-file and archive downloads from the chat Artifacts toolbar. The download button shows a check mark and blocks repeat clicks for three seconds. On macOS Desktop, completion offers to open Downloads.

- Web and Desktop: keep chat artifact toolbar tooltips above the column headings.

- Desktop: report failed browser IPC sends even when the underlying transport supplies no error details.

- Desktop: activate the visible Loop window for approved WebView pointer actions and verify color-guided click targets without rejecting unrelated animation elsewhere in the viewport.

- Web and Desktop: show recognized leading skill invocations only once in sent messages when blue skill labels are present.

- Desktop: scroll a referenced browser control into view through nested containers without activating it.

- Desktop: allow filling and typing into editable controls found by CSS selector after the usual checks and approval.

- Web and Desktop: keep the chat open when a draft update leaves a stale composer caret offset during skill lookup.

- Desktop: accept approved file uploads and file pickers when the WebView host reorders unchanged input metadata.

- Desktop: drop files onto a visible part of an upload region when the region extends beyond the browser viewport, including labels that pass pointer events to their container. Scroll offscreen drop labels into view before checking where to drop.

- Desktop: let browser input actions explicitly place the caret at the start or end of an editable control.

- Desktop: scroll custom browser controls into view before clicking and recheck that they are reachable.

- Desktop: apply printable keys and Backspace to referenced browser editors so autocomplete menus can respond to key presses and text edits. Recover a rich-text caret at the boundary of a non-editable region and report when the page cancels the key or the WebView declines the edit.

- Web and Desktop: fit videos within the Artifacts preview panel and reduce the gap below the download bar.

- Coding-agent: surface recognized MCP shared-directory and Media asset-path rejections with recovery guidance while keeping raw server diagnostics private.

- Coding-agent: show the supported search result limit in the Codemode tool instructions.

- Web and Desktop: align skill labels with message text and wrap them across the composer width.

### Removed

- Release workflow: remove Gitee branch, tag, and desktop installer mirroring. The website offers desktop downloads from GitHub only.

## [0.11.1] - 2026-12-06

### Added

- Website: show the current desktop download version above the Gitee and GitHub choices for each platform. Link directly to matching published installers when available and fall back to the source release page.

- Release workflow: mirror the main branch and pushed tags to a configured Gitee repository. Publish desktop installers and checksums to GitHub and Gitee from the same build, with upload progress and timeout recovery for Gitee and manual backfill for existing releases.

- Web and Desktop: view tool descriptions in the MCP catalog in Settings and expand individual tools to see input parameters with types in parentheses beside their names and required or optional labels.

### Fixed

- Web and Desktop: switch the session menu between Mark as read and Mark as unread, with both actions available from the sidebar.

- Desktop: recover Loop-owned headless Chromium when the backend exits, stops responding, or leaves the browser inactive, including after development supervisor failures.

- Desktop release workflow: accept the shared browser interface chunk when checking the npm package for desktop-only assets.

- Web and Desktop: keep rendered Mermaid diagrams visible while the rest of the response streams, and wait for an unfinished diagram's closing fence before previewing it.

- Web and Desktop: prevent held arrow keys from inserting stray characters in the chat composer.

- Web and Desktop: move the caret across selected skill labels without shifting them and type on either side. Open the skill picker from a query at the caret and insert the selected label in its place, preserving surrounding text. Select the entire draft, including skill labels, with Select All or a double-click.

## [0.11.0] - 2026-12-05

### Added

- Web and Desktop: open interactive maps from chat cards in individual tabs in the resizable side panel.

- Desktop: choose Built-in or Headless as the global browser mode and automatically switch unavailable WebView tasks to headless Chromium. The Browser settings tab uses the shared settings dropdown and switch, and lists running sessions in a table with a link to the triggering user message, status, idle countdowns, left-aligned icon actions, and a centered empty state with a browser icon. Each session can be closed or closed with its saved site data cleared. A Browsing badge in the sidebar marks chats with headless browser sessions. The chat header keeps the same Browsing badge and the Take control icon visible until its browser session closes, to the left of the divider when the side panel is open. The icon opens the manual control dialog when a tab is available, with a choice of tabs when multiple are available. The chat dialog shows input guidance beside its title and returns control to automation when closed. Idle sessions close five minutes after the task settles.

- Repository and release workflows: scan outgoing commits and generated npm and website files for common sensitive data, with an optional local pre-push hook.

- Web and Desktop: attach DOCX and ZIP files from the local composer. Uploaded files retain their original names, are stored in the receiving chat, and can be read by the model on demand.

- Web and Desktop: register requested file deliverables and explicitly delete registered copies in chat through one `artifact` tool. Browse, favorite, preview, reveal, delete, or attach saved files to a new independent chat from Artifacts. Supported image attachments reach vision-capable models as images. Deletion removes the registered copy, refreshes the list, and closes its preview. Coding-agent preserves original filenames in session-owned storage.

- Coding-agent: use `read` to extract DOCX body text and tables, list ZIP contents, read individual UTF-8 or image entries, and return PNG, JPEG, WebP, and GIF images as visual input.

- Website: publish structured data for Loop and its source code on the homepage, and include the site name and page language in social sharing metadata.

- npm package: add discovery keywords for Loop's coding agent, CLI, TypeScript SDK, and MCP support.

- Web and Desktop: select any chat protocol registered by pi-ai for a custom model provider, including native Google Gemini for compatible gateways.

- Desktop: select local files in browser upload controls, including hidden inputs inside open shadow roots, send them to a visible drop region, or wait for the user to choose files in the system picker.

- Desktop: query rendered DOM elements on the active browser page using CSS selectors, with field projection, optional text, bounds and visual styles, and compact updates for repeated queries.

- Desktop: send DOM keyboard events to the active browser page or a referenced control using standard key values, optional physical key codes and modifiers, and short holds with automatic release.

- Desktop: use `typeText` to insert plain text through the browser input path, including in custom editors that keep their own document state.

- Desktop: use Codemode to open websites, read pages, click and fill controls, and scroll in the current chat’s built-in browser. Restricted permissions require approval per action, and Full access authorizes each action automatically.

- Coding-agent SDK: register script-only tools with `codemodeTools` to enable Codemode without an MCP server.

- Desktop: open HTTP and HTTPS links from chat in browser tabs alongside Plan in the resizable side panel, with a continuous divider between the chat and panel. Switching conversations keeps up to five hidden pages live. Older tabs reload their last known address when reopened. Pages stay visible while the panel is resized, and tabs display the current page title when available.

- Web and Desktop: show or hide a draft credential with an eye button in model API key, MCP environment value and MCP HTTP header fields. Credentials are masked by default.

### Changed

- Desktop: reclaim idle headless browser sessions early under memory pressure, pause screenshots while the preview is hidden, and refresh unchanged pages less often.

- Web and Desktop: use an archive box icon for Artifacts and add a back button, a fixed-width file-type filter with dark-mode hover highlighting, search, and a My favorites switch that starts off and uses the same gray and blue palette as Settings switches. Source chat rows are borderless with a transparent default background and match artifact rows in height and hover background. Filenames are indented beneath their chat, with file-type icons and a borderless add-to-chat button. Columns start with a narrower Name column and remember width adjustments locally. The row actions button sits next to the last visible data column. Its menu opens to the right when space permits and uses the same compact icon rows and keyboard navigation as other Loop menus. Previews open in the shared resizable side panel with tabs, and the Artifacts filters sit below the title bar on macOS. The composer shows attachments as compact cards with file-type icons and filenames.

### Fixed

- Web and Desktop: restore the gap between project and first session highlights in the sidebar.

- Desktop: support dragging, keep scrolling inside the preview, preserve keyboard focus, and forward digit keystrokes in Take control. Recover the preview after transient errors and offer a retry if needed.

- Desktop: preserve recent control references across consecutive browser finds on the same page, and guide the agent to find form controls again after filling a field.

- Desktop: close blank headless tabs left behind by failed navigation and restore the previously active tab.

- Coding-agent, Web, and Desktop: preserve saved STDIO MCP environment values when editing arguments with the same launch command and working directory.

- Coding-agent, Web, and Desktop: retry transient model request and stream failures up to five times without repeating completed tool calls. The interactive CLI and chat timeline show the current reconnection attempt. Web and Desktop keep reconnection markers in place after the interrupted text and hide final model failure notices. Consecutive retries without new text update the same marker.

- Web and Desktop: add space between the conversation navigation rail and messages when the chat area is narrow.

- Web and Desktop: display sent images, text files, and Artifacts as compact attachment cards matching the composer. Image and text previews expand from their cards, and Artifact cards link to the receiving chat's saved copy.

- Website: use authored English search and social descriptions for documentation, reuse them across releases for unchanged pages, and report pages that need review. Declare the document language as English and use Getting Started as the canonical URL for the Docs landing page.

- Desktop: wait for a new browser tab to commit its first navigation before reading it, and give slow pages up to 12 seconds per read. Control lookups share that budget, and detailed browser instructions load on request.

- Desktop: find visible, custom browser controls by text, including tabs and pointer-styled controls, without requiring a button role.

- Desktop: recover a browser open request when the intended page is already active, including when an older host reports a lost tab reply. Distinguish a missing chat binding from an invalid tab reply.

- Desktop: hide the default WebView context menu in the app and built-in browser.

- Desktop: reuse an existing browser tab by default when the agent opens another address. An explicit new-tab request keeps the existing page open.

- Desktop: fill multiline plain text in browser rich-text editors that use contenteditable.

- Desktop: reduce repeated browser context by returning only matching controls from find, supporting compact snapshot updates, and grouping known actions with verification in Codemode.

- Desktop: apply browser page-script edits on the next development operation and ignore native-project TypeScript test edits without restarting the app.

- Desktop: shut down the development backend cleanly when the native app restarts while worker replies are pending.

- Desktop: return an empty result from browser control searches when waiting is off. Retry reads interrupted by navigation within the approved tab and origin, and wait for expected controls or text on request.

- Desktop: guide the agent to act on the current browser page and verify each outcome. Snapshots expose control hints and expanded states. The agent can submit same-origin GET forms and send DOM keyboard events to observed controls.

- Web and Desktop: show the horizontal chat header divider only while the side panel is open.

- Desktop: restore the macOS window controls to their title-bar position alongside the session-list toggle.

- coding-agent: allow Codemode discovery scripts to store results in a local variable named tools.

## [0.10.0] - 2026-11-28

### Added

- Web and Desktop: add a local development Debug setting for the floating OpenUI inspector. It defaults to on and remembers the local choice. Production hides the setting and disables the inspector.

- Web and Desktop: choose OpenUI components automatically in chat replies, including charts, tables, layouts, and forms. Form submissions show the action message in chat and pass raw values and display labels to the model as saved form data. Follow-up buttons send ordinary user messages. The model can use charts for trends, tables for multi-criteria comparisons, and forms for preference choices without an explicit component request. Component documentation loads by topic when needed, and renderer assets load when a chat displays an OpenUI block. Saved interfaces replay from history with official OpenUI components, and unsupported, malformed, or interrupted blocks remain readable as source. Bar chart category labels sit below the plot. Cards with extra positional arguments still render when the OpenUI parser can ignore them. Numeric metric display values render as text in overview and comparison cards.

- Web and Desktop: render illustrated step guides, adjustable shopping lists, countdowns, interactive maps with walking routes, Wikimedia Commons image searches, color swatches, what-if sales dashboards, and playable 16-step drum sequencers in chat. Maps load near the viewport, retain their view when adding a route, and show each stop number once in the card. The chat cards use OpenUI buttons, sliders, and table styling. The cooking topic includes a recipe card paired with a countdown.

- Coding-agent SDK: register host-supplied tools with `additionalTools`.

- Web and Desktop: mark read chats as unread from the sidebar context menu. The coding-agent SDK also supports marking saved sessions unread.

- Coding-agent, Web and Desktop: schedule project prompts with one-time, fixed-interval, calendar and time-zone-aware recurrence. Automation supports previewing upcoming runs, testing, editing, pausing and deleting tasks, and choosing a permission preset. Run history is grouped by date, loads on demand, and supports opening, archiving, restoring and deleting run records. Schedules use local files, recover after restart, and are also available through the CLI and SDK.

- Desktop: show the number of unread local chats on the macOS Dock icon and hide the badge when all chats are read.

- Website: add desktop downloads for macOS Apple Silicon, macOS Intel and Windows x64 to the right of the startup command on wide screens, hiding the download controls on mobile layouts and resolving the latest published desktop installer on each download with platform requirements and a release-page fallback.

- Website: add a responsive WebP cover to the OpenUI article and its blog listing in both languages.

### Changed

- Web and Desktop: reduce first-load OpenUI styles and reuse parsed statements and completed chat history while replies stream.

- Web and Desktop: render user messages in chat history as Markdown, with formatting such as lists, tables, links, and code blocks.

- Web and Desktop: share active scheduled chat lookups across project lists and forward chat reads only for the active scheduled session.

- coding-agent and Web UI: update the built-in model catalog to pi-ai 1.6.1, which removes the legacy OpenAI GPT-4 entry.

- Website: compact the homepage startup command and desktop download control with narrower widths, reduced button spacing and tighter download menu rows.

- Desktop: start development with the workspace Node runtime and Web assets for phone access, skip production packaging during startup, build the packaged backend directly from workspace sources, and generate only the native icons used by Desktop.

### Fixed

- Web and Desktop: show photo search results inside mood boards, support thumbnails from Wikimedia’s dedicated thumbnail domain, and route OpenUI external links through the normal link handler.

- Web and Desktop: render OpenUI cards when the model supplies a Card gap after the variant and omits the optional direction.

- Web and Desktop: offer retry and external walking directions when a map card cannot load an in-app walking route.

- Web and Desktop: keep the current OpenUI preview visible when a partial streaming update temporarily fails validation.

- Web and Desktop: reject malformed OpenUI documentation and demo sales query arguments, and prevent empty labels on interactive scenario cards.

- Web and Desktop: render OpenUI charts and cards when the model uses accented or non-Latin binding names.

- Web and Desktop: load each OpenUI scenario view on demand and show loading and failure messages for interactive chat cards.

- Web and Desktop: render OpenUI map cards when the model emits a named Stack gap beside a list of component references.

- Web and Desktop: render bold Markdown labels ending in a colon when followed directly by CJK text or a digit.

- Web and Desktop: use consistent vertical spacing between assistant messages and tool calls in the chat timeline.

- Desktop: show Loop when hovering over the macOS Dock icon during desktop development.

- Web and Desktop: stream scheduled chat replies live across local hosts, show a spinner while the chat opens or generates, and show the unread dot after generation ends.

- Web and Desktop: refresh Automation tasks and run history as soon as schedule changes are saved, so completed runs clear the running icon and restore the run action.

- Web and Desktop: pause, resume, cancel and delete scheduled tasks when another local host owns the scheduler, including requests with an empty body.

- coding-agent: restore native voice source downloads using the pinned upstream commit retained by Intel with the existing per-file integrity checks, retry transient failures with backoff, report failing files and original causes, and cancel outstanding downloads before a failed build returns.

- Website: render the homepage with inline styles and responsive product screenshots, and load the pointer trail and desktop installer lookup on interaction. Defer the full documentation search index to a separate chunk, loading it after the documentation page finishes loading and becomes idle or when search is used, with loading feedback and retry support.
- Desktop: run release bundling through a package script so pnpm supplies its runtime path, and allow manual recovery of desktop publication for an existing npm version from main.

## [0.9.1] - 2026-11-24

### Added

- Desktop: provide a manual CI build for unsigned test installers with automatic updates disabled.

### Changed

- Desktop: publish macOS ad-hoc and Windows unsigned installers through the npm-aligned tag release workflow without platform certificates, retaining signed update artifacts and automatic updates.

## [0.9.0] - 2026-11-24

### Added

- Web UI: add a wide-screen sidebar toggle in the panel's top-right corner, retaining a compact open button centered beside the folder icon in the conversation header after collapse and animating the sidebar while respecting reduced-motion preferences.

- Desktop: add a private Tauri application sharing Web/CLI configuration and saved sessions through the default data directory or LOOP_DATA_DIR, with a packaged Node runtime, macOS and Windows installer CI called by the vX.Y.Z-tagged Release workflow after npm and application GitHub publication succeed, npm-aligned versions, signed update manifests, background update checks, and automatic idle updates with explicit task stopping when sessions are active. An update icon beside Settings reports downloads, installation, task stopping or errors through its tooltip, with confirmation before stopping tasks to update.

### Changed

- Web UI and Desktop: share wide-screen sidebar layout, footer Settings, aligned list rows and message/composer widths, compact tool summaries and neutral surfaces. Desktop: shorten the native title-bar fade. Web UI: toggle sidebar sections directly while preserving scroll position and revealed entries, and combine adjacent tool-only messages into expandable summaries without merging across text or plan submissions.

- Web UI and Desktop: remove Home and open a sidebar menu containing Settings and Feedback. On wide screens, the popup matches the Settings button width and aligns with both edges as the sidebar is resized. Settings opens a modal dialog with a close button, Escape dismissal and focus restoration, preserving the underlying conversation and sidebar. Keep Feedback in the sidebar menu.

- Web UI and Desktop: set the default session-list width to 280px with a 240px minimum while restoring saved widths.

- Desktop: add a session-list toggle at the panel's top-right corner while expanded, moving beside macOS window controls with a compact circular background when collapsed. Animate the button position and sidebar collapse and expansion, respecting reduced-motion preferences. Enclose navigation and the session list in one darker panel with 20-pixel rounded corners matching the macOS window’s 28-point outer radius, consistent 8-pixel window-edge spacing, a plain border and a near-white panel background against a white workspace in light mode. Coordinate workspace, composer, hover and selection surfaces, including active navigation buttons, with neutral borders. Remove panel-edge shadows and inner highlights for a flat boundary. Use the same lighter workspace background for all surrounding gaps, including the top, left and bottom edges. Place navigation actions within the sidebar footer.

- Web UI: use a flat rounded sidebar with consistent outer spacing on wide screens. Remove the sidebar brand icon and align the Loop label with sidebar content in the macOS desktop layout.

- Desktop: integrate the session heading into the macOS overlay title bar with a solid header backing fading smoothly into approaching messages below the title bar, retaining inline renaming and vertically aligned native window controls with draggable header space. Respect reduced-transparency preferences.

- Web UI: anchor the new-chat composer at the same bottom position as active conversations, with the welcome content centered above it.

- Desktop: enable Vite frontend hot updates and automatic backend-source restart with page reconnection in desktop development mode, keeping the native window open for frontend and application-backend changes. Limit native restart watching to the Rust project and avoid rewriting unchanged Cargo versions during resource builds.

- Web UI: align the General and Appearance section labels with the muted typography and heading spacing used by Manage Skills.
- Web UI and Desktop: give the General settings Permission and Language dropdown controls a shared 182px width and 38px height, with vertically centered content and width constrained to the available space on narrow screens. Match the Language popup to its trigger width with aligned left and right edges.

### Fixed

- Desktop: remove the forced development update-icon preview and display the icon only after an update is detected, retaining error details for known updates.

- Desktop: accept server startup diagnostics in packaged smoke checks, use a file URL for the Windows development loader, and exercise backend reloads with a real file change in cross-platform CI.

- Web UI and Desktop: align the project options popup's left border with its ellipsis button, clamping the popup within the viewport when space is limited.

- Desktop: keep the update icon's accent color and transparent background consistent when hovered.

- Web UI and Desktop: align project session titles, inline rename fields, empty placeholders and Show more with the project-name text in the wide-screen sidebar.

- Desktop: start the macOS message scrollbar below the title-bar fade so its thumb stays fully visible and draggable, with a narrow theme-aware track inset from the window edge.

- Desktop: reduce the gap above the sidebar Loop heading by 12px.

- Desktop: hide navigation together with the session list on collapse, remove their background and layout space, and exclude hidden navigation controls from keyboard focus.

- Desktop: keep the title-bar drag region and session-list toggle in the same stacking context so the drag overlay cannot intercept button clicks.

- Web UI and Desktop: resize the session list directly on its visible border without an extra hover or drag border. Preserve the initial pointer offset so dragging starts without a width jump. Keep the desktop panel edge, content and toggle aligned with the pointer by disabling width and position transitions during dragging.

- Desktop: adjust the macOS traffic-light controls to align with the center of the 52-pixel title bar, with matching panel-toggle alignment and inset Home and Settings controls.

- Desktop: use the white-background application icon with transparent margins for consistent sizing alongside other Dock applications.

- Web UI: keep Settings navigation focus outlines inside each item so the scroll container displays the complete ring.

- coding-agent: validate workflow-only voice CI changes without attempting to republish existing voice resources, while retaining version checks for resource changes and voice tag pushes.

## [0.8.0] - 2026-11-21

### Added

- Web UI: show a blue dot on Home whenever an accessible unarchived chat is unread, including chats in collapsed projects and beyond visible list limits; clear it as read state updates and avoid application-shell rerenders for streaming updates that leave unread status unchanged.

### Changed

- Web UI: compact the conversation header with a shorter bar, smaller title and icons, while retaining mobile touch targets and inline title editing.

- Web UI: add a compact left navigation bar with Home aligned with the sidebar brand and a bottom Settings menu opening to its right, with rounded corners where it meets the session sidebar; open settings as a full-workspace panel with a centered content column and balanced side spacing, with Home and Escape returning to the existing conversation, retaining drafts and sidebar state and focusing the selected settings category on entry.

### Fixed

- Website: speed up blog cover loading with responsive WebP images, prioritize the homepage product preview, and load demo animation frames progressively while waiting for image readiness before transitions.

## [0.7.0] - 2026-11-14

### Added

- coding-agent, SDK, CLI and Web UI: add persistent session Plan mode with read-only investigation, clarification, versioned Markdown plans and explicit execution confirmation under existing permissions. Support CLI /plan, /execute, /implement and --plan. Web users can enable Plan from the composer Add menu, revise or skip a ready plan, and read each version at its originating conversation turn. Skipping persists completion and exits Plan mode without execution, including through the main HTTP route. Show preview cards with copy confirmation and Markdown download, plus a resizable, animated reading panel with closable toolbar tabs, keyboard navigation and reduced-motion support. Load the composer and panel components on demand to preserve the chat startup download budget. Agent: let successful terminal tools finish a run without another model request, pairing remaining calls as skipped.

- coding-agent, SDK, CLI and Web UI: add model-driven user questions using a title and optional non-empty string options, with no question type field. Guide the model to investigate workspace facts before asking for requirements, preferences, constraints or material implementation decisions, and decide low-impact reversible details itself. Put the recommended option first and keep recommendation hints in its option string rather than the question title. Support single-choice suggestions or custom text, default to the first option without automatic submission, and paginate Web questions with retained answers and a single final submission. Advance to the next question after an explicit option selection, highlight the selected number when revisiting, and keep final submission manual. Load question cards, approval cards and completed-answer history on demand to preserve the initial chat download budget. Show compact question cards above the mounted chat composer and a blue Needs input session badge, with no required/optional question distinction. Put browsing arrows in the card header and Skip plus Next/Send actions at the bottom; preserve composer drafts and allow explicit skipping on every question while rejecting blank text. Continue the same run after explicit answers, keep questions separate from permissions, reject stale or duplicate submissions, cancel waits when stopped, restore Web questions across reconnects and retain completed answers in history.

### Changed

- Web UI: render conversation navigation previews with the existing Markdown renderer, regular 12px text, a single foreground user line and up to three softer gray reply lines, preserving click-to-jump behavior. Load diagram rendering and copy controls only when a Mermaid block is present to keep the initial chat download within its budget. Keep edge previews beside their hovered marks so moving the pointer into the card does not close it.

- Web UI: keep conversation navigation marks evenly spaced in long sessions, leave 64px clearance above and below the rail, fade overflowing edges, and smoothly scroll the rail when the active mark touches the top or bottom content edge, letting the mark travel with the reading position before keeping it at that boundary and previews aligned.

- Website: use https://codewithloop.com/ as the public website, build assets and SEO metadata at the domain root, and update the README link and package homepage.

- Agent and coding-agent: upgrade the model runtime dependency `@earendil-works/pi-ai` from 1.1.0 to the 1.5 series, with 1.5.2 in the lockfile.

- Website: keep navigation on one row with a compact language toggle on mobile and show only the Loop icon on narrow screens.

### Fixed

- Dependencies: update `@hono/node-server` to 2.1.6 and Hono to 4.13.18 in the lockfile to resolve runtime security vulnerabilities.

- coding-agent and Web UI: keep immediate approval decisions out of pending interaction state so Full access and existing MCP session grants never flash approval cards or waiting indicators on mobile or desktop, while preserving paired approval events.

- Web UI: preserve the conversation position indicator while paging through unloaded messages instead of treating the end of a partial history window as the latest turn.

- Web UI: anchor conversation bookmark dots 3px to the right of their navigation lines, following width animations and rail scrolling.

- Web UI: focus new-session chat input only after it becomes editable, allowing immediate keyboard input without an extra click.

- Website: eliminate the dark gap above the homepage background on mobile.

## [0.6.0] - 2026-11-06

### Added

- Web UI and coding-agent: add a conversation rail with all turns visible, scrolling highlights, tapered hover animation, three-line reply previews and persistent bookmarks in session metadata. Indexed jumps load the previous, selected and next turns and align the selected user message at the top while preserving virtual scrolling, bidirectional history paging and live updates.

- Website: show the local-voice article's cover illustration on its latest card and beside its summary and byline metadata, stacking above the description on narrow screens, with bilingual accessible descriptions.

- Website: display labeled author, localized publication date and reading-time columns on the same row in blog article headers, with bilingual labels and optional update dates. Wrap columns on narrow screens.

- Website: publish a bilingual local-voice article with the Di byline, objective technical analysis and numbered sections covering model download and installed sizes, resource management, voice input and call submission, and local-inference privacy boundaries.

- Website: add a bilingual engineering blog using shared website page, card, search and illustration colors in both themes, with an expanded two-column latest card, compact cards elsewhere, a headerless article data table below the cards with date/category, title, author and reading-time columns with search beside its heading and incremental View more pagination for all articles and search results, omitting introductory copy and article counts, a two-column latest article, plain-text Docs, Changelog and Blog navigation with a blue active section with consistent layout across pages, a stable blog-aligned width, and rounded floating-bar scroll animation, and article pages with section links, code copying and related reading. Maintain a source-controlled JSONL article index alongside article edits, with direct agent maintenance and stale-index validation for listing, search and pagination without article bodies, and static bilingual Markdown content with publication validation, article metadata and a missing-page fallback; share the existing website language setting.

### Fixed

- Web UI: align the Show more projects action with project folder icons in the sidebar.

- Website: keep the GitHub link and language switch beside the brand on narrow screens, with navigation on a separate responsive row to prevent toolbar overflow.

- Website: preserve the browser-selected Light/Dark article image when opening its enlarged view.

- Website: prevent navigation focus from outlining blog article titles.

- Website: remove the bottom-left Blog link from the shared footer on every page.

- Website: align Home sections, navigation, footer, Docs, Changelog, Blog and all nested or missing pages with a shared container width and responsive horizontal padding. Let blog article headings and bodies use the available width, reserving sidebar space only when a section directory is present, and restore continuous article-table row dividers beneath titles.

- Website: configure public builds from the GitHub Pages host and base path, generate canonical links, sitemap and robots metadata, and provide bilingual blog URLs with reciprocal language links and a default social preview copied from the shared brand artwork during builds. Preserve language in article navigation and sharing, keep missing-page assets under the deployment root, document phone continuation and voice, and remove build-time import warnings and the monolithic SSR content bundle.

### Removed

- Website: remove the blog article Copy link button, its clipboard feedback and the category label above article titles.

- Website: remove the three placeholder blog articles and their bilingual index records.

## [0.5.0] - 2026-10-31

### Added

- Website: add latest-release Docs and historical Changelog pages with bilingual Docs/文档 and Changelog/更新日志 navigation beside the left-aligned brand. Generate documentation and notes during release preparation, reject stale snapshots, and expose website content only after npm confirms publication. Keep only the newest published documentation with no version selector or page-wide code-copy control. Keep the documentation search focus outline inside the navigation scroll area without clipping. Switch Home, Docs, Changelog, documentation articles and full release notes without reloading the page, retaining navigation and visible content during loading and supporting browser history.

- Local development: add `pnpm run sync` to install workspace dependencies with a frozen lockfile, failing when the lockfile is missing or inconsistent with package manifests.

- Repository maintenance: configure Renovate with dependency updates at any time, separate development and selected runtime dependency PRs, dashboard approval for ordinary major upgrades, and weekly lockfile maintenance in Asia/Shanghai. Refresh Renovate branches when they fall behind the base branch. Keep security fixes independent of ordinary approval gates, use Conventional Commit titles, and require manual merging.

- Distribution: create a GitHub Release after publishing `@loop-harness/loop` to npm, with version-specific changelog notes, the verified npm tarball and checksums. Name application releases `Loop vX.Y.Z — CLI, SDK & Web` and voice releases `Loop Voice vX.Y.Z — Local speech engine & models`.

### Changed

- Website: lead Capabilities with phone continuation and local voice, using concise bilingual copy with device revocation and remote-audio privacy notes. Refresh Chinese/English previews in native light/dark themes, show desktop and phone continuity, active voice input with queued messages, and in-chat model selection. Standardize preview layout, remove capture artifacts and keep the CLI launch command on one line. Add a circular GitHub repository link beside the header language switch with localized accessible labels and tooltips.

- Voice resources: advance the supported release to 1.0.1 and require a new semantic version for each public resource release. Reject tag/version mismatches and attempts to overwrite public assets; allow recovery only for drafts from the same source commit.

### Fixed

- Website: restore the missing Loop sidebar icon in all Chinese/English and Light/Dark homepage product captures, preserving the rest of each image.

- Web UI: reduce long-session rendering with a variable-height windowed list that mounts only nearby message and tool rows, uses aggregate height spacers and preserves history anchors while retaining disclosure choices, indexing timeline metadata, reusing unchanged tool state, batching streaming draft commits per paint and paging event snapshots before copying or buffering them. Preserve history anchors, final results and synchronous tool-start feedback. Measure mounted rows before paint, bind scrolling after parent viewport refs are ready and reconcile programmatic jumps so long replies and message ranges do not disappear into empty spacers.

- Dependencies: resolve known vulnerabilities in runtime transitive dependencies and the Vitest mocker by updating compatible locked versions and both Vitest declarations. Restrict Undici and Zod overrides to affected version ranges, and use the application's patched KaTeX version for Mermaid's otherwise vulnerable nested dependency.

- Distribution: exclude voice resource tags from application release triggers and remove GitHub Packages publication; GitHub Release creation now waits only for npm publication. Resolve release snapshot imports under native Node.js so metadata validation can run before dependencies are installed.

- Licensing: restore the complete standard MIT text in LICENSE and move the license scope notice to README with corrected brand-policy and font-license links, preserving the separate artwork and font terms.

- Web UI: preserve child project expansion and revealed chat counts across parent accordion toggles. Keep stacked sidebar headings and the scroll position stable when collapsing content, rather than revealing earlier Pinned and Chats lists.

- Web UI: label project-list pagination as Show more projects so it remains distinct from the last project's Show more chats action when both appear together.

- Web UI: use compact 4px spacing above Pinned, Chats and Projects headings, including below New task, and keep it consistent when stacked during sidebar scrolling. Prevent accordion toggles from shifting the sidebar through scroll anchoring; section navigation preserves the same heading clearance. Place the Projects add action before its chevron and align all three section chevrons vertically. Section labels and chevrons reopen collapsed lists in place without scrolling. Expanded lists scroll to the first row, or collapse items immediately when the first list item is directly below its own heading, including before the heading sticks and with normal project-row margins.

## [0.4.0] - 2026-10-29

### Breaking Changes

- coding-agent: persist sessions in version-3 directories containing meta.json, messages.jsonl and index.json. Explicitly opening a valid legacy session migrates it and retains its original JSONL backup; listing alone does not migrate. Older Loop versions cannot read new history. Session file accessors now identify meta.json; use SessionManager for reads and the collection accessor for session creation. See [session storage](packages/coding-agent/src/docs/session-format.md).

### Added

- Web UI: support persistent chats without a project, using independent working directories and the existing history, pin, read and archive lifecycle. Replace the standalone welcome page with the shared chat workspace and keep the composer mounted through the first message. Add a Chats sidebar section; Chats, Pinned and Projects initially show five entries and reveal ten more per Show more action. Project selection remains available only before the first message.

- Web UI: add a fixed New task button above the scrolling sidebar history, opening a new draft in the selected session's workspace, or an independent chat when no accessible project is selected. Align its icon with the Pinned heading, including with classic scrollbars.

- Web UI: keep the Pinned heading at the top while sidebar sessions scroll, then stack Projects beneath it when reached; reverse naturally when scrolling up and use the top position for Projects when no pins remain. Clip session rows passing behind the headings while preserving the original sidebar background without solid-color blocks. Click Pinned or Projects to scroll to its first row below the sticky headings; Projects expands if needed, with folding retained on its separate chevron.

- Voice build: automatically build, verify and publish engine/model packages, manifests and checksums to GitHub Releases when pinned voice inputs or build configuration change on main, or on voice-vX.Y.Z tags. Use explicit semantic resource versions for main pushes, keep manual runs build-only and replace same-name assets on existing releases with the latest verified build, uploading the manifest last and serializing voice workflows.

- coding-agent and Web UI: add optional local streaming speech input and continuous voice calls, with editable dictation, automatic submission, interruptible spoken progress, queued follow-ups, atomic safe-boundary steering and explicit task cancellation. Preserve typed drafts, existing approvals and session history; hangup does not cancel accepted work. Add authenticated, bounded WebSocket audio for local, paired remote and development access, with single-use tickets, device-revocation cleanup and foreground recovery. Unify Voice settings field columns, compact control dimensions, typography and step spacing. Label the Voice steps Select features, Install components and Test; add a Features field label and align the compact, fixed-width feature dropdown and microphone test controls with their respective titles. Show Voice profile names and descriptions together inside the dropdown options and omit descriptive captions from the microphone test step. Match the microphone and Test audio label typography; share the feature/device dropdown component with menus matching the trigger width, including option spacing, hover states, selection marks and keyboard navigation. Place speech-preview and microphone sampling controls on separate labeled rows; show a compact capsule with reduced vertical padding, denser, smaller waveform dots, continuous volume-sensitive waveform movement with background-noise suppression and a higher saturation threshold, preserving peak height while distinguishing ordinary and louder speech and smaller grey circular backgrounds with unchanged icon and hit-area sizes for discard and stop controls, showing the microphone-test capsule only after preparation completes and listening begins, while the disabled microphone shows a smaller spinner ring during preparation without changing the icon size or position, replace the sampling capsule with persistent final text and a Retry action in the same row on stop, keep the leftmost X during recording to cancel and hide the sample, and show Retry only after recording completes to clear the previous result and record again on the same prepared microphone and engine connection and keep the microphone row height stable across preparation, recording and results with scrollable long text, automatically finalize each microphone test after 30 seconds of listening with a countdown outside the capsule on its right, reserving its width before recording and showing 30S only after recording starts, restart sampling from the microphone and discard cancelled samples without verification or visible status captions with accessible labels and hover titles. Provide a three-step Voice settings flow for component installation and microphone testing; enable voice entry once the required components are ready, keep Step 3 testing optional and direct disabled-button hovers to Settings component details. Retain browser-local test completion for the selected profile, microphone and resource versions, requiring a new test after changes. Show compact chat dictation sampling controls beside an audio-reactive orb in place of Send, preserving other composer tools, preserving the editable draft above, with red Discard and Stop icons in Light mode, softer coral-red icons in Dark mode, a denser waveform with smaller dots, real waveform feedback and a reserved 60-second countdown; buffer dictation until completion, then populate the editable draft, while cancellation preserves existing content. Place icon-only Voice input and Call actions immediately to the left of Send, with symmetric spacing; keep Voice input visible with typed or transcribed drafts so recording can restart after Stop. Keep Call black in Light mode. Replace the bottom toolbar during calls with live microphone waves and a rightmost End call icon, without a Discard action; play a quiet locally synthesized melody during initial connection and reduced-motion-aware wave animation during connection and reconnection, stopping the melody on readiness, cancellation or failure. Manage verified resources on the backend computer with resumable downloads, repair, updates and uninstall; retain license notices and prepare macOS ARM64 assets through a manual build workflow. Discover published resources through a bounded, versioned Release manifest with protocol, pinned-model, URL and integrity validation; preserve installed resources on discovery failure without copying generated catalogs into Loop. Audio is processed locally without saving recordings; submitted text still reaches the configured Agent.

- Web UI: add a folder-icon Reveal action to the local session context menu, opening the saved session’s storage folder in the host file manager.

- coding-agent: add indexed three-round history reads, append message bytes on ordinary saves, commit metadata separately, recover uncommitted tails and rebuild missing or stale indexes. Use writable positioned file handles for append and truncation on Windows. Preserve full-history model execution. Archive and restore retain all three storage files and legacy backups; deletion removes complete session directories, migration backups and traces together, restoring staged files if the archive update fails.

- Web UI: load only the latest three conversation rounds in HTTP and event snapshots, fetching three earlier rounds per upward scroll with viewport preservation, retry and stream-change protection. Show a localized spinner and pause scrolling while fetching earlier messages; restore the visible message position before resuming, and preserve assistant component identity and tool expansion across prepends. Prioritize history requests, pause thumbnail sources during paging, decode images asynchronously and reserve media space to reduce loading contention and layout shifts. Keep live messages, timing and read receipts aligned with absolute history indexes; switching sessions resets the loaded window.

- Web UI: preserve inline local-file links within their sentences as downloads, and turn standalone assistant Markdown links to local files into download cards, with native audio/video controls and PDF previews in a new browser tab. Serve session-referenced project and temporary files up to 512 MiB with device authentication, streaming and byte-range seeking; force other file types to download. Playback and PDF display depend on browser support.

- Web UI: add installable production PWA metadata and icons, home-screen guidance, optional browser installation, explicit update/reload prompts and a themed offline page. Cache only validated static build assets; keep navigation, chat APIs, authentication and SSE online. Leave document navigation on private Dev Tunnels addresses to the browser so refreshes and Microsoft sign-in redirects retain the native navigation context; generic offline navigation remains available on other origins. Improve mobile safe areas, touch controls, scrollable approvals, wrapping composer controls and drawer focus isolation. Touch-keyboard Enter inserts a newline, with Send or Ctrl/Command+Enter to submit; switching chats no longer opens the touch keyboard automatically. See [mobile layout and PWA](packages/web-ui/src/frontend/docs/pwa.md).

- Web UI: add experimental Dev Tunnels controls in Settings with verified official CLI installation, resumable downloads, managed uninstall, Microsoft sign-in/sign-out and private tunnel connection/disconnection. Show compact four-step setup and device pairing, completion/failure markers and localized inline progress for installation, uninstall, sign-in, sign-out, connection and shutdown; hide the service address and redundant status captions. Preserve partial downloads on Pause, validate resumed ranges and verify the pinned executable before installation. Uninstall removes only the managed executable and preserves CLI credentials. Sign out finishes tunnel shutdown before account logout. Persist sign-in and reconnect booleans, restore the persistent tunnel after backend restart when enabled, and avoid credential-store probes when opening Settings. Explicit account or host operations may require system credential approval; errors remain in the responsible step with manual retry. Keep control commands same-origin and cookie-protected. Automatically show a one-use QR invitation in Step 4 after Step 3 connects, renew it automatically on expiry while connected with no pending pairing request, and provide a single-arrow refresh icon beside Paired devices for manual replacement or retry without changing the tunnel URL. Generate a fresh code after reconnect. Place brief phone-scanning guidance beside Paired devices and show the QR image beside the paired-device list, without a pairing link; cap the list at the QR image height with vertical scrolling for additional devices. Keep Step 4 green while a valid device remains paired, show each device’s authorization expiry, and mark expired devices with a red cross and a re-pairing prompt; expired records remain removable until the next approval prunes them. Add isolated remote ingress with one-use QR invitations, phone requests and desktop confirmation codes, Secure HttpOnly device cookies, hashed credential storage, fourteen-day expiry and device revocation. Require exact Origin and CSRF checks for remote chat commands; terminate active HTTP/SSE access on revocation or tunnel disconnect. Unpaired devices see only pairing, while desktop configuration and project administration stay local. See [setup](packages/web-ui/src/backend/docs/remote-access.md) and [device pairing](packages/web-ui/src/backend/docs/remote-devices.md).

### Fixed

- CI: pin Linux verification to Ubuntu 24.04 so runner image upgrades do not break Bubblewrap sandbox preparation before repository checks start, preserving the existing required-check name so successful runs unblock merging.

- Web UI: restore full-width waveform controls in place of composer tools during voice input and calls, adding an animated audio-reactive orb at the rightmost Send position while respecting reduced-motion preferences. Give Send and the orb the same fixed-size footprint without extra padding, use equal-sized, vertically centered idle voice and Send controls with a compact 4px gap between voice entries and an 8px gap before Send, and keep audio animation inside the orb without outward scaling; the model selector remains directly before Voice input.

- Web UI: keep connection music looping during initial voice startup through direct audio output, separate from the speech media stream; readiness and cleanup immediately silence and disconnect all tone nodes, and subsequent reconnection stays silent.

- Web UI: narrate complete voice-call replies and intermediate assistant text in ordered short segments instead of limiting replies to two sentences or dropping queued narration; retain unread updates until playback is ready. Start narration at completed streaming sentences and prefetch one synthesis segment during current playback to reduce startup and between-segment delays.

- Web UI: route local voice playback through a managed media audio element to improve browser echo-cancellation compatibility while preserving live microphone capture and interruption; release playback tracks on failure or hangup.

- Web UI: replace the lower voice-call panel with microphone, spoken-reply and correction icon controls in the composer toolbar, retaining a single red Stop control to end calls and removing the lower submission-status text row. Select correction by default on call start or resume, clearing it after the next submitted utterance.

- Voice installation: report connection failures as download errors rather than generic resource-operation failures, preserving partial files for retry.

- Voice settings: share in-flight Release discovery across concurrent status requests, retry unavailable catalog checks and retain installed engine readiness when discovery fails, preventing false unpublished-package states.

- Web UI: reduce voice-input startup by preparing microphone capture and the backend concurrently, skipping unused TTS loading and integrity reads for dictation and microphone tests while retaining synthesis for calls and speech tests; clean up prepared calls on microphone failure or cancellation.

- Web UI: replace whitespace-only composer drafts when inserting dictation so empty editor line breaks do not precede recognized text.

- Web UI: close the local voice preview connection and release microphone capture when playback finishes, mute input during preview, label the playback test Test speech, show a compact spinner around its icon while preparing audio and display the sample text with a highlight following elapsed audio playback, and keep preview loading, completion and failures independent of microphone-test state and Step 3 completion.

- Web UI: keep the microphone test Stop control available during intermediate phrase transcription; only explicit finalization disables Stop. Stopping chat or test dictation drains queued microphone frames and the final partial PCM frame before requesting recognition completion, while retaining the transcription connection until queued audio is finalized and explicitly acknowledged, then inserts the completed text instead of closing after 1.8 seconds or an earlier phrase result. Drive the microphone spinner from detected local speech energy while recording, retaining rotation through quiet speech and brief pauses with a lower continuation threshold and a 1.2-second silence hold instead of using intermediate transcription status; retain connection and finalization feedback.

- Web UI: start Settings microphone samples in session-independent test mode and finalize their last phrase on Stop, avoiding startup rejection for a missing chat session.

- Web UI: show one Voice Download icon button until all components are installed, then replace it with an Uninstall icon button; download installs speech synthesis even when the input profile is selected. Treat user-stopped installation as paused without a failure message, disable Download and provide a Resume icon to continue partial downloads from their retained percentages, reporting the on-disk offset before waiting for network data; verified installed packages retain completed markers during resume instead of flashing loading. Install independent packages concurrently, aggregate download progress, let unaffected packages finish after individual failures and wait for all workers before activation, cancellation cleanup or retry. Show four horizontal package markers with evenly spaced circles, single-line ellipsized package names underneath with full-name hover titles, detached horizontal separators, per-package percentages inside inner progress rings filling clockwise from the top with gradient strokes, subtle orbiting halos and looping comet highlights along the downloaded arc, green completion checks and a red failure cross with per-package error tooltips on hover or keyboard focus, with an info icon beside each package name showing only that package’s sizes, version and license on hover or focus, without storage paths or a trailing divider. Prioritize current package operation states and error reasons over installed-file readiness in info tooltips. Restore fixed-position tooltip styling so package details remain visible above Settings on hover. Place each Voice step title beside its step number. Place the installation action directly after its title above the evenly spaced packages, with per-package progress only and errors on a separate row.

- Voice build: use the dedicated VOICE_RELEASE_TOKEN Actions secret for publication and report missing credentials explicitly, supporting release tag creation for commits containing workflow changes.

- coding-agent: allow pinned voice model downloads through Hugging Face's AWS CDN and create nested model/license directories during clean asset preparation, while retaining exact-host redirect checks and size/SHA-256 verification.

- Web development: keep the gateway, private Tunnel and device authorization alive across backend source reloads under `pnpm dev`. Restart only the business worker, return a retrying recovery page during startup, and reject unavailable API calls without queuing or replaying commands. Automatically build the phone frontend on startup and rebuild after source or build configuration edits, debounce and serialize updates, and preserve the last successful frontend on failure. Browser disconnects and SSE termination during worker replacement avoid spurious abort/termination errors; unexpected failures and incomplete data responses still fail. Running generation is interrupted; production and direct Web startup retain their existing lifecycle.

- Web UI: bound remote startup authorization checks and chat downloads, exposing a retry action instead of waiting indefinitely. Reload the root page after a failed module download and provide an HTML fallback when startup scripts stall. Bound explicit PWA update activation with a reload fallback; on origins other than private Dev Tunnels, show the generic recovery page on navigation timeout or HTTP 503 as well as network failure. Preserve native private-tunnel navigation and authentication responses.

- Web UI: remove the browser's brief touch-tap highlight on mobile and prevent long-press text selection across navigation, session lists, menus and action controls. Use the mobile layout below 768px and on coarse-pointer touch viewports up to 1024px, keeping portrait phones and unfolded compact foldables consistent across the sidebar, composer and Settings. Use a fixed mobile viewport and 16px base, message, session title and tool text, a larger composer and header, 44px toolbar controls and keyboard-resizing viewport metadata. Hide inline session pin buttons in mobile layouts while retaining pin actions in the context menu. Retain keyboard focus indicators and selection in messages, code, file contents, error details and text inputs.

- Web UI: recover session and list streams after foreground return, network restoration and stale heartbeats, using bounded backoff and existing cursor replay/snapshots without replaying commands. Preserve loaded chats on transient authorization-check failures, show offline/retry guidance, and retain unconfirmed prompt identities after timeouts or HTTP 5xx. Delay reconnect guidance for two seconds so ordinary session switches do not flash warnings; show offline guidance immediately. Reject browser prompt submissions targeting an obsolete server stream before execution.

- Web UI: display local raster images referenced by assistant Markdown through session-scoped image responses, including project screenshots and temporary images. Show message images as horizontally scrollable thumbnails with a larger preview, previous/next controls and detail inspection. Zoom around the selected image point on click or tap. Support image-only two-finger zoom and bounded dragging on phones without zooming the page; reset the view when switching images. Require an existing message reference, validate file boundaries and image signatures, and retain device authentication for phone access.

- Web UI: preserve the private tunnel URL across reconnects and backend restarts by persisting the tunnel identity, verified origin and ingress port. Retain the cloud tunnel on disconnect, sign-out and uninstall, recover interrupted provisioning, and reject missing resources or occupied ports without silently changing addresses. Existing temporary tunnels need one new pairing at the stable address; same-browser device authorization then survives restart until expiry or revocation. Confirm fresh, stable cloud host connectivity before completing connection, check health every thirty seconds, and reconnect at the same address with bounded exponential backoff after host exit or confirmed disconnection. Keep Disconnect available during connection and recovery; stop, sign-out and shutdown cancel recovery; repeated failures remain actionable without opening account login.

- Web development: keep the API and active sessions running when Vite configuration fails. Serve the last built frontend or a retrying unavailable page, retry frontend initialization on page requests, and exclude frontend build configuration from backend restarts. Build frontend assets in staging and publish only successful builds with atomic file replacement, retaining old hashed resources for open tabs and keeping the active frontend available through Node and Vite rebuilds.

- Web UI: use root-served public icon URLs in development and production, avoiding Vite public-directory warnings while preserving theme-aware loading icons and static logo caching.

- Web UI: keep the latest messages above the composer when the phone keyboard opens or closes while the conversation is at the bottom; preserve manual history positions and fit the mobile shell to the visible viewport.

- Web UI: apply the saved or system theme and loading-screen background directly from HTML before application resources load, preventing a white flash on refresh. Show a 48px theme-aware Loop icon beside medium-weight 20px loading text from the initial placeholder through chat loading.

- Web UI: preserve SSE anti-transformation headers on remote device connections so intermediaries are instructed to forward streamed chat updates without compression or response rewriting while keeping responses uncached.

- Web UI: serve a lightweight standalone phone pairing page with the device-name form already in HTML, independent of chat downloads and authorization-check latency. Keep the pairing form hidden on ordinary refresh while checking authorization and loading chats, so paired devices return directly to chats; show a fresh QR invitation form immediately. After authorization, download the chat entry and shell in parallel and reuse the fresh in-memory authorization check. Defer Settings until opened and math/code highlighting until needed, keep ordinary messages readable during renderer downloads, and negotiate gzip for static scripts/styles. Distinguish a browser without a pairing request from an expired request, so opening a bare tunnel URL in a new browser or incognito window asks for pairing without incorrectly claiming expiry. Preserve an unsubmitted invitation in same-tab session storage for up to five minutes after capture so refresh does not lose it; clear it after submission or successful authorization, and keep server expiry and one-use checks authoritative. Retain localized pairing, comparison codes, retry guidance and ongoing access checks.

- Web UI: serve the built frontend from the workspace Web package when pnpm dev hosts remote pairing, fixing the phone page returning 404 while the local Vite page works.

- Web UI: preserve the original Host and Origin when starting Dev Tunnels so phone scans and pairing requests pass the isolated ingress checks instead of returning invalid_host or invalid_origin. Allow cross-site top-level navigation to the public pairing page after browser handoffs or sign-in redirects, retaining strict checks for APIs, frames, writes and foreign origins.

- Web UI: remove the browser focus outline appearing between Model and Effort menu rows while retaining the theme-aware keyboard focus background.

- Web UI: align all Settings section titles to a shared position and heading height so switching sections no longer shifts the title.

## [0.3.1] - 2026-10-17

### Changed

- CLI, SDK and Web: publish the 0.3 feature set with local execution traces and session-linked trace cleanup. See the 0.3.0 notes below for the complete feature changes; 0.3.0 was not published to npm.

## [0.3.0] - 2026-10-17

### Added

- Website: add an independent bilingual React marketing site with static HTML, responsive layouts, live system themes and locally hosted fonts. Present reviewed product captures and animated provider, longer-task and MCP/Skills workflows using fictional data, paired language/theme assets, clean edge-to-edge crops and accessible playback controls. Include a copyable startup command, benefit-led feature descriptions, and consistent-height Web/CLI/SDK examples with syntax highlighting and code scrolling. Support reduced motion, keyboard navigation and local privacy/terms dialogs. Keep website code, assets and builds separate from the Loop application; validate website PRs independently and deploy the verified static artifact to GitHub Pages from main.

- telemetry and coding-agent: add an independent local trace package with ordered JSONL records, bounded storage, inactive-log retention, credential filtering and deterministic shutdown draining. Capture configuration, queued inputs, logical model calls including summaries and titles, tools, approvals, compaction and save outcomes without changing Session version-2 storage or execution results. File-backed sessions default to content capture; SDK callers can select metadata/stream modes or disable recording. Reduce capture overhead with single-pass filtering, metadata content skipping, serialized snapshot reuse, batched writes and early bypass of disabled recording while preserving event order and flush boundaries. Use schema-bound event names and payload contracts with compile-time checks for required, incorrect and extra fields, documented in the dot-separated [event catalog](packages/coding-agent/src/docs/trace-events.md) with typed forwarding for complete observations and Core adaptation that preserves business subscriptions; existing local records retain their original names.

### Changed

- coding-agent and Web: delete matching local trace segments, payloads and manifests with a session after draining its writer; preserve logs on archive/restore. Reject active trace writers and restore staged history and logs when staging or archive-index updates fail. Infer trace roots for managed SessionArchive directories and support explicit roots for custom storage.

- Web UI: open a blank GitHub issue from Feedback without a prefilled bug title or report body; remove the Bug report issue template.

## [0.2.0] - 2026-10-12

### Breaking Changes

- Agent workspace API: replace `step()` and the `runAgentLoop` singleTurn argument with complete `prompt()` / `continue()` execution and steering/follow-up callbacks. Use `continue()` to resume existing user history; move host scheduling into the loop boundary contracts. See [Agent loop](packages/agent/src/docs/agent-loop.md#scheduled-inputs-and-checkpoints).

- coding-agent and Web protocol: remove the obsolete execution-section timing APIs (`SessionRunTiming`, `run_timing`, `state.runTimings`, `SessionManager.getRunTimings()`) and Web draftPhase state. Update `SessionManager.commit(messages, runTimings?, runtimeContexts?)` calls to `commit(messages, runtimeContexts?, promptTimings?)` and remove timing/phase subscriptions. Existing version-2 sessions still open; old timing metadata is ignored and omitted on later saves. See [session storage](packages/coding-agent/src/docs/session-format.md).

### Added

- coding-agent and Web: add FIFO message queues with editing, drag/keyboard reordering, deletion and safe-boundary steering after complete tool batches. Show compact single-line queue rows in a panel joined to the composer, with Steer, a delete icon and editing inside the more-options menu. Add dotted hover/focus drag grips, full-row drag previews, dimmed placeholders and animated neighbor movement with midpoint insertion, edge scrolling and cancellation on queue changes. Hold messages out of scheduling while editing and let later messages run first. Edit queued messages in the main composer with complete text, attachments and Skills, hiding the corresponding row while reserving its position. Use the ordinary input surface without an editing banner or Cancel control, and show only a black Send arrow while editing, including during generation or pause. Sending retains that position unless a later message was dispatched during editing, in which case it appends the edited item to the queue. Successful sends restore the prior composer draft; SDK cancellation retains its original-position contract. Failed saves keep the edit and scheduling hold. Keep the composer editable during generation. With existing queued inputs and a new draft containing text or attachments, show only Send; restore Stop after the draft is cleared or accepted. Stop retains queued inputs and replaces the composer Send arrow with a black Resume button containing a white triangle; Resume continues from completed history without duplicating user input, clearing drafts or replaying finished tools. Retain visible streamed text on Stop with a per-attempt stopped duration and divider, and append separate response segments on Resume without replacing prior output or timing. Save interrupted text as aborted history excluded from model replay; never execute unfinished streamed tools. Queue and pause state remain in memory and survive browser reconnection to a live server. Agent consumes steering and follow-ups inside a complete prompt/continue loop with one cancellation signal; coding-agent retains editable queue storage and refreshes Skills, system context and tools per dispatched input. Save completed model/tool batches before dispatching subsequent inputs and retain queue items when preparation or saving fails. See [message queue](packages/coding-agent/src/docs/message-queue.md).

- coding-agent, CLI and Web: add manual and automatic context compaction without replacing original history. Before every main request, including tool continuations, summarize older complete turns at ninety percent of effective input capacity; retain the newest complete turn, remeasure the candidate and allow one bounded emergency pass when necessary. Atomically save incremental summaries, boundaries, Skill snapshots, system checkpoints and native summary usage, supporting cancellation, restart and pending-save recovery without repeating tools. Web and CLI expose /compact; Web provides a composer command menu with an estimated context/window percentage and matching progress ring, planner-backed availability, transient no-work feedback, conversation status and a persisted completion marker. Preserve drafts on failure, Stop cancellation, current prompt timing and locally refreshed context estimates. See [compaction](packages/coding-agent/src/docs/compaction.md).

- Agent and coding-agent: track model-input origins through normalization, including filtered failures and tool-result repairs. Map history indexes, runtime anchors, selected Skill revisions and compaction summaries through isolated `AgentSession.modelInputProjection` metadata. Preserve complete history and pairing while expanding Skills only in model input and retaining legacy snapshots. See [model input projection](packages/coding-agent/src/docs/model-input-projection.md).

- coding-agent, SDK and Web: expose ready MCP tools through isolated `codemode` scripts instead of sending every schema in initial model declarations. Discover names and selected schemas on demand, execute nested calls sequentially through existing argument validation and approvals, and retain only emitted output with compact call statuses. Bound execution time, call count, heap and output; cancellation stops pending work and failures preserve partial output without retrying completed operations. Keep ordinary tools directly available. See [Codemode](packages/coding-agent/src/docs/codemode.md).

- coding-agent, CLI and Web UI: discover personal and project skills asynchronously, expose a budgeted metadata catalog and load full instructions on demand through `load_skill` or explicit selection. Add Settings → Integrations → Skills with GitHub/local/create previews, transactional installation, enable switches, update previews and confirmed managed uninstall; preserve failed inputs and scroll with cancellable stage overlays. Add a keyboard-operated `$` skill picker, exact-source draft selections and durable loaded-instruction revisions in chat history. Render explicitly selected skills as blue icons and names aligned with the body text baseline and typography inside sent user message bubbles using saved metadata, preserving labels after reopening history and restoring exact skill selections when copied user messages are pasted into Loop, with readable plain-text clipboard fallback; remove the separate Loaded skill disclosure below user messages. Release unchanged submitted Skill tokens and composer text on delivery confirmation, preserving the next draft during generation, failure or cancellation. Keep composer skill tokens as static labels without click actions; Backspace at the text start removes the last selection. Use a hand cursor on skill labels and show theme-aware description tooltips on hover or keyboard focus, retaining descriptions in new loaded snapshots and resolving older labels by exact source on demand. Display the picker above the composer with compact single-line rows: an outline skill icon, name, truncated inline description and right-aligned Personal/Project source; keep full descriptions and duplicate-name source paths in tooltips. Use plain-text empty/search states, concise generic guidance, a loading spinner and an Escape hint; distinguish unavailable skills and discovery errors. References and scripts follow existing tool permissions; installation does not execute scripts. See [skills](packages/coding-agent/src/docs/skills.md).

- Web UI and coding-agent: add background MCP discovery and tool calls over STDIO and Streamable HTTP, with persisted global connection configuration in a private file and write-only environment/header values in management views. Add Settings → Integrations → MCPs with searchable servers, enable switches, editing, deletion, retry, transport drafts, and compact inline forms. Overlay Save with connection status, preserve scroll and failed inputs, and return to the list on success. Allow two minutes for STDIO setup while keeping startup, enabling, Retry and HTTP discovery deadlines short. Refresh changed catalogs on the existing connection and snapshot ready tools per prompt without blocking startup or chat. MCP calls follow live session permissions: Full access allows automatically; restricted presets require approval or an exact memory-only tool/session grant. Configuration changes, reconnects, disablement and catalog refresh revoke stale calls and grants; display-name-only edits preserve grants. Submit only connection fields, ignore obsolete server/tool permission fields, and preserve readable server/tool labels in existing direct-call results. Server declarations never bypass approval; calls never automatically retry. See [MCP integration](packages/coding-agent/src/docs/mcp.md).


- coding-agent, CLI and Web: check the complete context budget before every main model request, including tool continuations and text attachments, reserve response capacity, and reject overflow with full history preserved. SDK sessions accept an optional per-request `maxTokens`; include native fixed-thinking adjustments without double counting, preserve desired reserves before context-based clamping, and retain the model ceiling for unknown or uncapped protocols. Inspect final payload caps before sending, reject invalid or unreserved limits, and expose an optional `requestOutputTokenLimit` separately from native usage. Summary checks reserve their own bounded output instead of the main model ceiling. Expose ContextBudgetExceededError, context_budget events and state.contextBudget; retain native provider usage in saved assistant messages. Web reports accepted over-budget attachment runs as settled errors and keeps request deduplication intact.

- Web UI: show three dots waving in sequence in the Jump to latest button during connected generation. Show the down arrow on hover or keyboard focus and restore the animation when interaction ends. Restore the down arrow after generation or disconnection, preserve click-to-jump behavior, and use static dots for reduced motion.

- coding-agent and Web UI: record independent prompt duration metadata and prompt_timing events. Show Working for below the user message during generation, then Worked for above the final response with a thin divider. Display seconds below one minute and minutes with remaining seconds thereafter, such as 2m 5s. Preserve completed durations across refresh, reconnect, reopening and save retries; stop on errors/cancellation and exclude saving or background title work.

- Web UI: show a project-only capsule in an inset, rounded gray strip attached to the new-session composer, with a rounded folder outline, a neutral hover/focus capsule and centered 14px white cross in a compact 16px gray circular removal button, searchable registered-project selection and Add folder through Create project. Focus search when opening the menu, filter names without case sensitivity, and keep search and Add folder visible while the project list scrolls. Allow independent chats without a project; require accessibility for selected projects and preserve unsent input, attachments, model, effort and permissions when switching draft projects.

### Changed

- Web UI: replace the bottom Settings button with a text-only More entry opening an upward menu containing Settings and Feedback, without a logo, chevron or sign-in entry. Settings opens the existing panel; Feedback uses only a leading paper-plane icon sized to balance with the Settings icon and opens GitHub’s new-issue page with a pre-filled bug report. Add the matching repository issue template with reproduction steps, expected/actual behavior and environment fields.

- Agent, coding-agent and Web: preserve tool argument validation and display metadata compatibility, and keep system messages out of the visible conversation. Existing session storage remains unchanged.

- coding-agent and Web: place current permission guidance in `<permissions>` within the system prompt, save initial system sections and subsequent changed-section checkpoints, and expand selected Skill instructions as `<skill>` blocks in anchored model user messages. Preserve original user input, images, revisions and permission enforcement; replay legacy runtime snapshots. Optional version-2 header metadata records prompt changes and compaction checkpoints without native system transcript messages or a storage-version change.

- coding-agent, CLI and Web: build system instructions from separate sections with XML labels for rules, cwd, project context, tool names, tool usage, MCP servers and Skills. Keep full direct-call declarations in the request's `tools` field, supply a compact canonical name array in `<tools>` and keep usage rules in `<tool_usage>`, without duplicating descriptions or schemas. Introduce ready MCP services separately in `<mcp_servers>` with codemode access and bounded initialization instructions, and put a budgeted Skill catalog with handles, names and scope in `<skills>` instead of new runtime messages. Add `McpManager.snapshot()` to capture service metadata and callable tools together without waiting for discovery. Refresh rules and catalogs on each user prompt and reuse them during tool continuations; discover MCP schemas on demand and load Skill bodies on demand. Preserve project instruction order and source paths, custom base replacement, permissions and existing stored runtime snapshots; escape wrapped text and paths and count rules, catalogs and declarations in the context budget. See [context files](packages/coding-agent/src/docs/context-files.md).

- Web UI: replace the Plugins section and its internal tabs with separate MCPs and Skills sections under Integrations, with their own headings and search, a plug outline for MCP navigation, using Manage Skills and Search Skills capitalization; replace the skill project dropdown with keyboard-operated Personal and named project tabs plus an icon Refresh control. Fit project tabs to the available width, collect overflow in a compact More projects dropdown behind an ellipsis button with keyboard navigation and outside-click dismissal, and promote the selected project when space permits. Add an Installed overview above scope tabs, aggregating unique personal and registered-project sources, showing at most six matching skills with Show more to expand all and Show less to collapse back to six. Search both lists and route overview actions to the source project. Show each scope separately, default installation to the selected scope and identify the target project in the form. Keep scope controls locked during installation and fall back to Personal when the selected project is removed. Align each integration title with its compact 32px search field and Add on the first row, with Manage MCPs/Skills on a separate row below; share search icon, typography and responsive sizing; position Skills Refresh between search and Add with a clearer circular arrow icon, and remove the MCP server-count badge, extra toolbar row and list footer hint. Align list controls, row insets, icon tiles, text hierarchy, blue enable switches and empty states across MCPs and Skills; default MCP and Skills lists to two columns with compact 56px rows, 32px icon tiles, 13px names, 12px secondary text and smaller row actions; use one column on narrow panels and tooltips for truncated names, descriptions and connection status, with source details available on opening a row. Open skill details in a separate modal above the preserved list, with rendered Markdown instructions in a scrollable area, a header enable switch, expandable source/files and fixed uninstall/update/chat actions. Keep failed operations in the modal and restore focus on close without closing Settings. Share Add menu styling while keeping actions within their section: MCPs offers only Add MCP server; Skills offers creation, GitHub installation and local folders. Use 16px outline icons, compact 32px rows, 12px labels and a narrower dropdown opening the selected form in place. Use a black Add button with white text in Light.

- Web UI: keep the Full access composer permission trigger transparent like Read only and Workspace write, retaining its orange icon and text and the shared hover/focus behavior. Opening the permission menu by click keeps focus on the trigger instead of highlighting Read only; keyboard navigation remains available. Replace blue focus outlines on the permission trigger and Full access confirmation buttons with subtle background feedback while preserving modal focus containment and restoration.

- Web UI: reduce the conversation header's minimum height from 64px to 48px and vertical padding from 10px to 5px on desktop and mobile.

- coding-agent and Web UI: require a concise model-authored text plan before every tool batch in the same response, including continued work, retries and verification after earlier results; each plan covers its own batch. Display plans, collapsed tool batches and final replies in history order without relocating streamed text. During generation and execution, each batch shows its latest generated or currently running call with a soft light band sweeping left to right over stationary gray text in both themes, pausing briefly between passes; once all calls finish, show a localized completion summary with explicit failure counts. Expand batches to inspect calls and their parameters/results, preserving open disclosures across updates and reconnects. Batch summary and tool row labels use the primary text color on hover/focus and reveal a right-pointing chevron, which points down while the disclosure is open. Missing plans are not synthesized, and conversation messages are unchanged.

- Web UI: replace the Projects add flow with a Create project dialog, an optional custom name, an Add button that opens the system folder picker, and a removable source-folder row. Default blank names to the folder name and preserve inputs after failed creation. Match existing dialogs with a compact 480px width, 18px title and 13px controls.

### Fixed

- coding-agent and Web: keep saved history readable when its provider has been removed. Omit idle context estimates for unavailable-model placeholders until a configured model is selected.

- Web UI: keep the latest sent user message aligned at the top through tool execution and approval/composer resizing, recovering browser-clamped scroll positions while respecting manual scrolling and Jump to latest.

- Web development: use a separate `tsx watch` process to restart the backend when its loaded source files change without Node watch mode, preventing dependency-tracking messages from breaking the Codemode worker protocol. Keep frontend Vite HMR and exclude frontend source from backend restarts.

- Web UI: mount tool parameters and results only while both their row and containing batch are expanded, and release detail DOM on collapse. Preserve expanded rows and live execution status across streaming updates and reconnects without truncating saved output.

- coding-agent, CLI and Web: keep quotes literal in system-prompt section bodies, including the canonical tool-name array and usage rules, while escaping XML delimiters and source-path attribute quotes.

- Agent and coding-agent: use literal current `tools[].name` values for capability reports and direct calls without inventing or stripping namespace prefixes, explicitly identify an unregistered parallel wrapper despite stale assistant claims, and describe sequential execution. Availability replies are instructed to omit unavailable tools; saved messages and response text remain unchanged. Unknown calls return bounded current-tool guidance without dispatching nested arguments; provider request tests cover exact declarations across Chat Completions, Responses and Messages.

- Web UI: keep Settings at a consistent width and background across all sections, including MCPs, Skills and configuration forms, with shared compact navigation on narrow screens.

- Web UI: remove stacked message and tool-group margins between consecutive tool batches in the flat conversation, keeping a compact gap without reserving space for hidden thinking.

- Web UI: keep the Create project dialog and source-folder area at stable dimensions during folder selection, removal, saving and errors, with overflowing content scrolling inside the dialog.

### Removed

- Web UI: remove resolved approval outcome labels above the chat input, including Allowed once; show approval cards only while requests are pending.

- Web UI: remove the reasoning disclosure, nested execution timeline, elapsed-work header and internal reasoning scroll area, including their draft-phase tracking, timing events, persistence and shared status logic. Hide thinking in the conversation while retaining native events, stored messages and model replay; reopened history shows phase updates and collapsed tool completion summaries.

- Web UI: remove typed project paths, browser directory navigation, picker capability discovery, and directory listing endpoints. Folder selection uses the local macOS system picker; unavailable pickers show a retryable error.

## [0.1.2] - 2026-10-05

### Changed

- CI and distribution: upgrade checkout, Node and pnpm setup, and artifact actions to releases that use Node.js 24, removing deprecated Node.js 20 action runtimes from checks and automated publishing.

## [0.1.1] - 2026-10-05

### Added

- Distribution: publish new stable vX.Y.Z tags through GitHub Actions and npm Trusted Publishing after validating the package version, release notes, main-branch ancestry and version availability. Require Linux, macOS and Windows checks and publish the verified Linux tarball with provenance. Registry trust must be configured for release.yml before the first automated release.

- CI: add Windows type, formatting, architecture, build, portable behavior and installed-package checks. Keep the full suite and POSIX PTY/confined-shell integration on Linux and macOS; restricted Bash remains unavailable on Windows. Normalize architecture paths and checkout line endings, and adapt npm installation and graceful-shutdown verification for Windows.

### Changed

- Distribution: require exactly one Unreleased section at the top of the changelog and validate the newest release below it against the package version. Publishing requires an empty Unreleased section.

- CI: run checks when pull requests are created, reopened or updated, without separate branch-push or post-merge runs. Branches without a PR and direct pushes to main no longer trigger automatic checks; release tags still run verification through the Release workflow. Let each operating system finish its checks independently when another matrix job fails.

### Fixed

- coding-agent: use consistent native workspace paths so Windows short names and path casing do not falsely reject write/edit operations as a changed workspace. Preserve workspace-boundary and symlink-replacement checks.

- Web: recognize native Windows path separators when rejecting static assets that resolve outside the packaged Web directory.

## [0.1.0] - 2026-10-05

### Breaking Changes

- CLI, SDK and Web: require Node.js 24+ and replace Bun with pnpm, Vite, tsdown and Vitest. Move source modules into private workspace packages with enforced public dependency boundaries. The public root package is named @loop-harness/loop and ships a Node CLI, SDK and prebuilt Web UI through npx @loop-harness/loop web; the executable remains loop. Workspace consumers use @loop/agent and @loop/coding-agent; installed SDK consumers import @loop-harness/loop. Setup assumes a fresh installation, with no conversion of session or provider files. See [development and distribution](docs/development.md).

- coding-agent: approval requests now wait indefinitely by default. ApprovalRequest.expiresAt and DEFAULT_APPROVAL_TIMEOUT_MS may be null; consumers must handle an absent deadline, or pass timeoutMs: 120_000 explicitly to set a bounded SDK wait. See [approval deadlines](packages/coding-agent/src/docs/approvals.md#deadlines).

- coding-agent and Web: managed sessions and standalone mutating tools now default to read-only instead of unrestricted host access. Restricted Bash requires macOS Seatbelt or Linux Bubblewrap, blocks networking and filters inherited environment variables; unavailable sandbox backends fail closed. Session headers use version 2 with required permission metadata; other versions are rejected without rewriting data. Select workspace-write explicitly to allow workspace mutations, or danger-full-access only when unrestricted execution is intended; see [permissions](packages/coding-agent/src/docs/permissions.md).

### Added

- Web UI: render Mermaid code blocks in assistant responses as borderless, theme-aware previews with no view toggle or source disclosure. Show a top-right copy icon on hover or keyboard focus, always available on touch devices, to copy the original Mermaid text. Keep its background transparent even on hover to blend into the preview. After successful copying, show a checkmark for three seconds before restoring the copy icon; each diagram has independent feedback and repeated copies restart the timer. Debounce streaming updates and fall back to copyable source on rendering errors. Use strict Mermaid security and SVG sanitization; keep response copying and saved history unchanged.

- Web UI and coding-agent: pin or unpin sessions with a hover/focus icon button or the context-menu action below Rename, using a rounded diagonal pushpin outline in both locations. Show pinned sessions above Projects in most-recently-pinned order, without duplicate project entries, and keep them accessible when Projects is collapsed. Persist optional pinnedAt in each session header through SessionManager.setPinned(), preserving history and activity timestamps across concurrent saves. Return pin metadata in session summaries and synchronize browsers through list notifications, including collapsed projects and reconnects. Archive and project removal retain header pins for restoration. Remove browser pin storage and state without fallback; failed requests retain accepted state and refresh for recovery.

- coding-agent: add session-owned approval requests with unique IDs, pending snapshots, allow-once/reject decisions, cancellation, indefinite waiting by default, optional explicit SDK timeouts, and paired approval events. Require an explicitly registered host interaction handler; missing or failing handlers, invalid/stale responses, and never policy cannot authorize requests. Cancel outstanding requests on abort, run completion or disposal, and never persist pending decisions or grants. Bind managed tool approvals to the actual call ID, validated arguments and operation scope. Allow one exact file replacement with path/content/identity rechecks, or one explicitly requested unsandboxed Bash invocation with host filesystem, network and environment access, while preserving the session preset. Protected storage remains denied to file approvals. Denial, timeout and cancellation prevent dispatch; queued file operations can cancel while another call awaits approval, and failed commands never automatically rerun with broader authority. Expose ApprovalOperation snapshots for review. Web and interactive CLI provide allow-once/reject controls showing exact arguments, reason and file or host-shell scope without an expiry countdown. Web approval summaries use Allow this operation with ${mode} permissions: ${justification}, with a localized prefix, the original model explanation and expandable operation details. Built-in file approvals expose optional permissionMode display metadata derived from the canonical target: workspace-write inside the workspace, danger-full-access outside; unsandboxed shell calls show danger-full-access. Labels do not change the exact-operation grant or session preset, and older requests without a tier retain generic copy. Write/edit accept an optional brief justification, falling back to the policy reason; explanations cannot grant authority and require no extra model call. Web approval cards use an orange rounded border, a tinted Waiting for approval header and right-aligned Deny/Allow once buttons; Allow once has a black background and white text. Web decision endpoints use local request checks; interactive connections share one handler per session, preserve existing pending requests across disconnects and session switches until a decision, cancellation or shutdown, and refresh after stale or uncertain responses without retrying execution. Print and piped input remain noninteractive. See [approval APIs](packages/coding-agent/src/docs/approvals.md).

- coding-agent: persist read-only, workspace-write and danger-full-access presets per managed session, expose idle-only SDK switching and permission_changed events, and support a new-session settings default. Constrain built-in writes with canonical path checks and atomic replacement, protect Loop storage, and sandbox Bash and descendants with private per-call temporary storage. Keep the system prompt stable by projecting durable runtime-context snapshots into model requests only on initial use or policy changes; restore their original positions without affecting displayed conversation history, titles or timing indices. Expose RuntimeContextSnapshot and SessionManager.getRuntimeContexts(), with optional context metadata in commit(). Built-in single-call approval requires an explicitly registered host handler; without one, additional authority is denied. Web adds an idle-only permission menu beside the attachment button below the input, with descriptions, a selected-state checkmark and an orange full-access indicator. Full access requires a separate confirmation dialog describing file, command and network scope; cancellation leaves the saved preset unchanged. Settings → General adds a server-persisted Permission default for new Web sessions across all projects, with matching shield icons, per-level descriptions, a selected checkmark, orange Full access styling and Full access confirmation; existing sessions and CLI/SDK defaults remain unchanged. CLI adds --permission-preset and /permissions, preserving saved presets on resume and leaving new-session defaults independent.

- Web UI design assets: deliver the approved electric-blue Loop icon with editable SVGs, PNG sizes, monochrome marks, Web and macOS exports, and usage guidelines. Use the design in the sidebar, welcome screen, browser favicons and Safari icons. In-app icons switch between the primary charcoal tile with a white-to-blue mark in Light and a white tile with a charcoal-to-blue mark in Dark; System follows the browser preference while explicit selections take precedence. Reserve the icon artwork and application copies under a separate brand asset policy, excluding them from the software's MIT license; retain SIL OFL 1.1 licensing and attribution for the open-source guide fonts. Consolidate icon studies into the final asset package.
- Web UI and coding-agent: archive a project's confirmed chat selection without deleting history and persist archive membership independently of conversation saves. Settings → Archived → Archived chats groups history by project with counts, timestamps, project/chat filters and Unarchive actions. Support confirmed deletion of one archived chat, a project's archives or all archives. Preserve drafts on archive and retain archives when re-registering a removed project.
- Web UI: dismiss composer and session error notices, including run cancellation, with a close button while preserving drafts, attachments, validation, session outcomes and save recovery. New errors appear again, and dismissal does not carry over to another session.
- Web UI: show a rotating ring at the right edge of session-list rows during response generation, then a blue unread dot for completed output that has not been viewed. While awaiting approval, show a yellow dot to the left of the session title and a static clock icon in place of the right-hand spinner, taking priority over generation and unread indicators and remaining visible across session switches. Clear the unread dot only when the latest content is visible in the focused conversation; selecting a chat alone does not mark it read. Web UI and coding-agent persist a boolean unread in each session header across browser changes and restarts, and synchronize indicators through list notifications. SessionManager.markRead checks the viewed message count inside the history write queue so stale receipts cannot clear newer output. Lists render unread directly, without completed-turn fields, read-position caches or a separate receipt file. Failed receipt saves remain unread and retry while the completed content is visible. Keep long titles truncated and respect reduced-motion preferences.
- Web UI: attach UTF-8 text and code files through **Add → Files** or paste, preview or remove them before sending, and retain names and contents in conversation history and uncertain-delivery retries. Show sent files as compact filename pills with visible extensions and expandable contents. Send up to four text files without per-file, combined-text or prompt-body byte caps; reject unsupported formats, binary content and invalid encoding without truncation. Full text enters model context, with provider errors handled through the existing failure flow.
- coding-agent and Web UI: generate durable conversation titles asynchronously from user prompts, with first-user-message fallback names for new and untitled historical sessions, manual renaming, explicit regeneration, and live header/sidebar updates. Empty sessions show New session. Web uses the first prompt; SDK hosts can choose first-prompt or all-prompts generation and a separate model. Failed or stale title requests do not replace accepted titles or affect the main conversation.
- Web UI: add a Settings dialog with General, Models and Appearance tabs under Personal, and Archived chats under Archived. Use regular-weight gray group labels aligned with navigation icons, keyboard navigation and focus restoration.
- Web UI: initialize the interface language from the browser's supported languages and remember manual Chinese or English selections without reloading or interrupting conversations.
- Web UI: add System, Light, and Dark theme previews and persist the selected theme across visits. System follows browser color-scheme changes. Theme styling requires Chrome/Edge 123+, Firefox 120+, or Safari 17.5+.
- Web UI: manage multiple built-in and custom providers with write-only credentials, three custom API protocols, model discovery and editable model metadata. Fetch adds all models from the matching built-in Provider ID catalog or the custom endpoint as editable rows, retaining gateway settings and existing edits. Expand rows to edit capacities or delete models before saving; empty custom model lists remain empty. Start the provider list empty and show only saved providers. Remember model selections for new conversations and preserve readable history when providers are removed.
- coding-agent: expose provider catalog/runtime configuration and optional restoration of history with an unavailable model, while keeping prompt authentication checks.
- Web UI and coding-agent: configure the model and supported reasoning effort from a popover beside Send, listing only saved providers' models under their display names, with search, keyboard controls, session persistence and remembered defaults. Use a compact 280px-wide popover that adapts to narrow screens. Custom models offer effort directly without a capability checkbox; Default sends no explicit reasoning settings.
- Web UI, coding-agent and Agent: send image attachments from the composer using the picker or paste, preview/remove them, preserve them in session history and retain exact images on uncertain delivery. Provider forms no longer require image/reasoning capability switches.

### Changed

- CLI, SDK and Web: minify distributed JavaScript, disable production source maps, strip generated source-location comments and check build and package contents for source files or recovery metadata. Preserve public SDK declarations and required licenses. These controls reduce source exposure; they do not prevent reverse engineering of locally distributed code.
- Web UI: compact project and session action menus with 28px rows, tighter padding and rounded corners. Use 13px labels and 20px icons, and narrow the session menu. Reduce project-row options/compose and session-row Pin/Archive buttons to 24px with 16px icons and smaller hover backgrounds.
- Web UI: reduce vertical spacing between user messages and their replies, reasoning sections or Looping indicators while preserving space for timestamp and copy controls.
- Web UI: center the input in new empty chats, with the theme-aware Loop icon and **Loop everything** stacked above it. Return the input to the bottom once the conversation starts, preserving drafts and composer controls.
- Web UI: initially show five sessions per project, with a localized Show more button that reveals ten more per click and disappears when all sessions are visible.
- Web UI: scroll each newly sent user message to the top of the conversation and keep the viewport steady while the response streams. Reserve space for short turns, preserve manual scrolling, and make Jump to latest a one-time action without automatic response following. Display it as a compact down-arrow button with a localized tooltip and accessible label.
- Web UI: replace user and assistant message Copy labels with a bottom timestamp and copy icon shown on hover or keyboard focus, keeping the controls visible on touch devices and preserving copy success/failure feedback. Use localized Copy message and Copy response tooltips for user messages and assistant replies, respectively.
- Web UI: expand reasoning sections by default for active turns and preserve their current expansion state when generation ends; restored history starts collapsed with its duration/status header. Keep nested execution timelines expanded when revealed. Limit reasoning items to 420px or half the viewport height, with an internal scrollbar only when content overflows and headings kept outside the scroll area. Show compact tool rows directly without the intermediate call-count accordion, labeling them with the actual file path or command and a localized action that follows execution state. Prefix each row with a read, write, edit, command or generic tool icon, independently of the status icon on the right. Keep long labels on one line with an ellipsis and full details available on expansion. Use tighter spacing between rows and action updates, with a 6px gap between execution steps so the next action heading stays close to the preceding tool batch, retaining their indentation and a left vertical line shortened at both ends, with a spinner during execution, a green check on success and a red cross on failure. Keep individual tool details collapsed initially and preserve expansion choices through completion and reconnect.
- Web UI and coding-agent: remove tool-description and before/after narration guidance from the default prompt. Keep each user turn's intermediate updates, thinking and tool batches in one collapsible execution section, with a shared timeline and a separate final answer. Stop the execution icon when reasoning ends without waiting for answer generation; resume it for subsequent reasoning or tools. Show live elapsed work time and failure counts; freeze duration when execution ends and persist it across refresh and history reopening. Expose optional runTimings metadata and run_timing lifecycle events; older sessions retain status labels without inferred durations. Use compact tool rows with adjacent input/output panels. When updates are absent, summarize single-action batches with call counts and mixed batches with distinct actions in first-appearance order, using the interface language without another model request; unknown tools retain their names. Preserve expanded details during streaming and reconnect, and keep streamed parameters current. Custom system prompts retain their replacement semantics. Remove the per-call Bash description parameter and its display parsing; Bash rows show the actual command, with streamed argument updates and a separate execution-status icon. Static tool capability descriptions and frontend-generated action headings remain.
- Web UI: replace five-second session-list polling with server-sent list change notifications. Refresh background titles, generation status, projects and archived chats across browser pages when they change; resynchronize lists on reconnect and batch bursts without fetching on each streamed token.
- Web UI: rebalance font sizes with 13px navigation, 14px chat text and input, 12px secondary labels and 18px settings headings. Use a 14px Projects heading with tighter spacing above the first project and 14px No chats placeholders. Keep project and session names at 13px, reduce oversized chat titles and retain 16px mobile input.
- Web UI and coding-agent: highlight session rows on hover and reveal a one-click Archive button. Add a right-click menu with inline Rename, immediate Archive and confirmed Permanently delete. Deletion failures stay inside the confirmation and clear on close or a new action, without leaving an error beneath the session title. Busy-project guidance explicitly includes deletion. Permanent deletion removes the selected chat's history and local drafts, including for unarchived chats; project files remain intact. SessionArchive.delete accepts archivedOnly: false to explicitly include unarchived history while retaining the archived-only default.
- Web UI: group all projects beneath a collapsible Projects heading with a down/right chevron, preserving the selected chat and individual project expansion states. Reveal the heading chevron and Add project button on hover or keyboard focus, keeping them visible on touch devices without shifting the layout. Use open/closed folder icons and a highlighted project row with hover/focus actions. Replace the project + button with a compose pencil and inline Rename/Remove links with a two-item Archive chats/Remove project menu, available through the … button or right-clicking the project row. Both menu items use the same neutral text and icon color. Both actions require confirmation; busy projects and failed requests retain their state.
- Web UI: give the project sidebar a frosted-glass background in Light and Dark themes, with translucent tint, backdrop blur and a soft edge. Use subdued gray for Projects and a softer No chats placeholder. Keep an opaque fallback when blur is unsupported or reduced transparency is requested.
- Web UI: replace routine session status labels above the input with **Looping...** at the end of the conversation during generation, using a left-to-right highlight animation with reduced-motion support. Keep the same label when translation resources are unavailable. Preserve reconnection, error and save-recovery notices.
- Web UI: move attachment upload into a lower-left **+** menu under **Add → Files**, preserving image selection, paste and previews. Align the input text, caret and attachment previews with the left edge of the **+** button's circular hover background. Change the input placeholder to **Loop anything...** and remove the visible keyboard shortcut hint.
- Web UI: simplify the conversation header to a folder icon matching collapsed project nodes and a session name closer to the folder icon and a background matching the conversation. Remove the extra gap between their controls while preserving click areas and title padding. Highlight the name on hover with horizontal text padding and edit it inline with Enter to save and Escape or blur to cancel, synchronizing the header and sidebar. Remove the project path and separate rename/regenerate buttons.
- Web UI: remove the model selector from the session header and place it in the input box.
- Web UI: replace the sidebar language selector with a Settings button. Use a compact rounded hover highlight with narrow side insets, translucent shading and balanced spacing above and below the row.
- Agent and coding-agent: use generic gateway, model, and credential placeholders in usage samples.
- Web UI: move the standalone model configuration entry into Settings → Models. Model menus show only configured providers. See [provider storage](packages/web-ui/src/backend/docs/providers.md#storage).

### Fixed

- Web UI: prevent the unconfirmed-delivery warning from flashing during normal message submission or while waiting for SSE after HTTP acceptance. Keep duplicate sends blocked across session switches and preserve recovery for lost responses, reloads and server restarts.
- coding-agent and Web: exclude unsupported session formats from discovery without modifying files, preventing one incompatible history file from blocking project lists and supported conversations. Clear stale active selections after a session-not-found response while preserving drafts and attachments, and show backend details for generic API errors.

- Web UI: focus the chat input after creating or switching sessions and after sending a message, preserving the caret at the end of restored drafts without scrolling the page.
- Web UI: keep a generating session's sidebar spinner visible when switching to another session or reconnecting. Preserve the last live status while refreshing the list, reject older in-flight list responses, and let background completion updates clear the spinner.
- Web UI and coding-agent: stream the latest assistant reply outside the height-limited reasoning area immediately, without waiting for completion, requesting display markers or buffering unclassified text. Keep thinking, explicit commentary and identified tool batches in reasoning; if a later call identifies an unclassified text draft as an update, move it into its tool batch. Preserve reply placement through completion and reconnect, partial replies and errors on failure or cancellation, without changing raw messages. Follow live reasoning within its scroll area until the reader scrolls up. Keep tool rows visible before results with a spinner during execution and success/error icons afterward. Synchronously commit tool-start updates so event bursts cannot skip the running state, and briefly retain the live spinner for fast successes (200ms minimum) without delaying tool results, execution or answers; failures and restored history remain immediate. Preserve raw events/history and restore streaming placement and tool state on reconnect.
- Web UI: align the reasoning section's left edge and the Looping indicator with the final answer text on desktop and narrow screens.
- Web UI: align tool parameter and result panels to the same height when displayed side by side, preserving independent scrolling and the stacked layout on narrow screens.
- Web UI: give the composer's **+** button and Send/Stop button matching 12px outer insets, keeping the circular hover and send backgrounds symmetrically spaced from the border and aligned with the input text's inset.
- Web UI: remove the blue outline from dialog close buttons, including automatically focused project confirmation dialogs, and use a subtle background highlight for keyboard focus.
- Web UI: keep Archived chats at the same Settings dialog width as General, Models and Appearance, avoiding resizing when switching sections.
- Web UI: align sidebar session titles, inline rename text and No chats placeholders with their project names. Keep project and session names in the same theme-aware foreground color across default, hover, focus and selected states. Give project and session highlights matching widths and equal gaps to the sidebar edges, including when classic scrollbars are present, while retaining text indentation and a narrow gap between adjacent rows. Use compact 32px project headings, 2px project margins and reduced list padding to bring projects, their first sessions and the next project after a session or Show more closer together. Align the rightmost action buttons across Projects, project and session rows, using consistent icon sizes, spacing and hover styling, with a compact Add project plus glyph.
- Web UI: immediately show and expand the added project, reopen the Projects group and scroll the folder into view. Re-adding a registered folder reveals its existing node without duplication; empty projects show No chats without creating a session.
- Web UI: explicitly serve the approved Loop favicon for browser tabs and address bars with SVG, PNG and ICO assets. Add Safari Apple touch and pinned-tab mask icons at dedicated URLs, with revalidated routes and conventional icon fallbacks.
- Web UI and coding-agent: keep New session as a draft until the first user message. Do not write empty Web history files or show drafts in the project list; include the conversation as soon as its first user message enters the live run, including attachment-only messages. Hide older unarchived history without user messages without deleting it. Add SessionManager.draft and userMessageCount summaries for this lifecycle.
- Web UI: filter the attachment picker to supported image types and text/code extensions, excluding PDF, PowerPoint and other unsupported formats by default while retaining upload validation.
- Web UI: right-align sent image attachments with the message bubble, removing unused space to the right of image previews.
- Web UI: retain text and code attachments when pasted together with images instead of silently dropping non-image files.
- Web UI: correct the composer model menu chevron to point down when closed and up when open.
- Web UI and coding-agent: retain the model runtime thinking-level mappings for matching custom provider models, exposing supported Extra high and Maximum efforts and passing their mapped values to the configured gateway without changing connection settings.
- Web UI: keep custom provider dialogs within the viewport with only the model list scrolling; connection fields, headers and actions remain fixed while fetching or expanding models.
- Web UI: translate Settings titles, navigation, headings, and descriptions when switching languages. Refresh translations during development hot updates so new strings do not appear as raw keys.

### Removed

- CLI and Web: remove redundant development command aliases, the singleton provider API and storage conversion, and implicit Web model fallback to CLI environment settings. Web setup uses Settings → Models and the provider collection API.

- Web UI: remove assistant reply avatars and their reserved column during streaming and in completed history, keeping replies, reasoning and the Looping indicator aligned.
- coding-agent and Web UI: remove the prompt-specific text-marker protocol, prefix buffering, phase inference from text and marker stripping in rendering, copying, CLI and SDK output. Native assistant phase metadata remains supported. Existing marker strings are ordinary text; saved history is not rewritten.
- Web UI: remove the Copy button beneath tool results.
- Web UI: remove session tabs, their open/close state and cached titles. Switch conversations through the project sidebar; remember only the selected session across reloads. Preserve drafts, attachments during session switches, saved history and background runs.

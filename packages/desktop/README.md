# Loop Desktop

Tauri 2 application for macOS Apple Silicon, Intel macOS, and Windows x64. The private desktop package includes Node 24, the Web frontend, and the Web backend. Desktop versions follow the root package version.

Loop opens in its own window. Its local backend starts automatically without launching the standalone Web command or opening the system browser.

On macOS, choose **Loop → About Loop** in the menu bar to see the version of the running desktop app.

## Operating systems and processors

| Operating system | Processor architecture | Installer |
| --- | --- | --- |
| macOS 14 Sonoma, macOS 15 Sequoia, macOS 26 Tahoe | Apple Silicon ARM64 (M series) | DMG |
| macOS 14 Sonoma, macOS 15 Sequoia, macOS 26 Tahoe on compatible Intel Macs | Intel x86_64 | DMG |
| Windows 10, Windows 11 (64-bit) | Intel or AMD x86_64 | EXE (NSIS) |

The configured macOS deployment minimum is 14.0. Windows requires Microsoft Edge WebView2 Runtime, handled by the Tauri installer. Each Mac must support its installed macOS version.

These are the desktop distribution targets. Local builds have been checked on Apple Silicon; the CI matrix builds on macOS 15 ARM64, macOS 15 Intel and Windows Server 2022 x64. Installation and runtime validation on each listed operating system remain pending. Windows Server is a CI build host here.

Desktop installers currently cover these two macOS architectures and Windows x64. Linux, Windows ARM64, 32-bit Windows, iOS and Android are outside the current desktop distribution targets.

## Development

Install Node 24+, pnpm, Rust 1.90+ and the platform prerequisites for Tauri 2. Run `pnpm install --frozen-lockfile` and `pnpm desktop:dev` from the workspace root. Run `pnpm desktop:build` to prepare packaged resources for smoke tests, or `pnpm --filter @loop/desktop bundle` to build a local installer.

Run `pnpm desktop:dev --side-by-side` from the workspace root to launch Loop Dev alongside the installed app. Loop Dev uses a separate app identifier and stores its projects, sessions, and settings under `.tools/loop-dev-data`, overriding `LOOP_DATA_DIR` for that launch. To use the installed app's default data directory in development, quit the installed app and run `pnpm desktop:dev` with the default data settings.

Resources are written to this package's dist directory. Installers are written to src-tauri/target/release/bundle. The root npm build selects its workspace dependencies explicitly and excludes desktop resources and dependencies.

Desktop generates only the PNG, ICNS, and ICO files listed in its Tauri config from assets/icon.png when they are missing or older than the source. The source uses the white-background Loop artwork. Its 1024-pixel transparent canvas contains centered 824-pixel artwork with 100-pixel margins for balanced Dock sizing.

The desktop:dev command runs the backend source with the same Node installation as pnpm and serves the local frontend source through Vite with React Fast Refresh and CSS hot updates. It builds the Web static frontend at startup for phone access. To refresh those static assets after editing the frontend, run `pnpm --filter @loop/web-ui build:frontend` from the workspace root. The development update notice also supports hot updates.

### Development updates

The [launcher](scripts/dev.ts) builds the Tauri debug binary with Cargo and runs a private copy. The [development supervisor](scripts/development.ts) coordinates updates across all chats. The packaged updater stays disabled in development.

- Frontend and stylesheet edits use Vite immediately without an update notice.
- Backend, shared protocol, telemetry and agent edits queue one backend restart. The open page reconnects to workspace and session event streams through the same gateway without an explicit page reload. During a planned restart the gateway holds new API GET requests for up to 10 seconds. While the Updating pill is visible, it hides the reconnect prompt in the same chat for up to 10 seconds, even when only polling detects the restart. Repeated notifications do not extend this deadline. Offline and save warnings remain visible. A failed restart or a reconnect that exceeds 10 seconds restores normal error handling. Writes are never queued or replayed. Frontend imports still follow normal Vite update rules.
- Rust source, native permissions and Tauri configuration edits trigger a background build with Cargo's locked dependency graph. The current window stays open even when all chats are idle. Backend changes can apply while Cargo is still compiling. If compilation fails, select **View error** above the composer and save the corrected source to try again.

After a successful native build, select **Update ready** above the composer or open **Settings → General**. The dialog offers **Restart** and **Cancel**. If tasks are running, it shows how many will stop and labels the action **Stop tasks and restart**. Cancel or press Escape to keep working and apply the update on the next launch. Frontend or backend features that depend on new native behavior become available after the desktop restarts.

The [update coordinator](scripts/development-updates.ts) counts running tasks across chats, including those waiting for approvals or user input. Before an automatic backend update or requested native restart, the worker blocks new requests and flushes sessions. A changed task count requires renewed confirmation before stopping tasks. A reload or restart can close interactive terminals and browser tabs.

In existing conversations, the update notice floats above the right edge of the composer. When a session card is open, the notice stays in the layout to avoid covering the card. It stays hidden in New Chat. Switching chats preserves the pending update. For a waiting backend update, select **Update now** and confirm **Stop tasks and update** to interrupt tasks and restart the backend only.

Restart the development command manually after editing the launcher, supervisor or gateway. Closing the app normally shuts down its worker without relaunching. The next development launch builds the latest source. Resource builds write Cargo version files only when the version changes.

The [browser page scripts](src-tauri/src/browser-page/) are written in TypeScript. Vite bundles them into self-contained JavaScript for WebView and Chromium. During desktop development, saving a page script rebuilds its browser bundle without restarting Tauri, and the next browser operation reads the updated bundle. Publishing retries briefly if Windows is still holding the previous bundle open. Packaged apps embed the WebView bundles and ship the same bundles for Chromium. Run pnpm desktop:build before running Cargo directly.

On macOS, the development build runs as the `Loop` executable so the Dock shows `Loop` on hover. Tauri uses `mainBinaryName` when packaging the release executable.

## Project Terminal

In a project chat, open the side panel and choose **Terminal**. Each tab opens an interactive local shell in the project directory. The terminal supports direct input, paste, Ctrl+C and resizing. macOS uses the account’s shell and Windows uses the configured command processor. Shell commands run with the desktop user’s permissions. This terminal is available in the desktop app for local input.

Switching chats, switching tabs and hiding the panel preserve the shell and its recent output. Close the tab to stop its shell. Removing the chat or project, reloading the desktop interface, or quitting the app also closes the associated terminals. Up to eight terminals can run at once. Open a new tab after a shell exits or a terminal fails to start.

## Browser tabs

Drag the panel divider to resize the page without reloading it. Responsive sites use the panel width for their own layout. If the page still overflows horizontally, Desktop reduces it to fit, down to 50% to keep text legible. Widening the panel restores the original size when space allows. Very wide pages may still require horizontal scrolling. An explicit browser zoom takes precedence for the current document.

In a project chat, choose **New tab** or press Cmd+T on macOS or Ctrl+T on Windows while the Loop interface has focus. Type a file name to see local project matches, a web address to visit a page, or a query to search Google. Select **Enter full view** to expand the panel across the chat area. **Enter split view** restores the previous width. Cmd+Shift+B on macOS or Ctrl+Shift+B on Windows returns from full view to split view or toggles the panel in split view.

Select the address bar to edit the current URL. A domain or an HTTP or HTTPS address takes priority. Loop uses HTTPS for bare domains and HTTP for loopback addresses such as `localhost:3000`. For other text, the first matching history entry is selected when available. Use the arrow keys or click to choose a different page or the Google action. With no matching page, Enter searches Google. Only confirming a web action sends the request. Escape cancels edits and restores the current address. Navigating from the toolbar keeps the current tab and its back and forward history.

**Settings → Browser → Browsing history** lets you search by title or URL, reopen a page in the active chat, remove a single entry, or clear a time range after confirmation. Loop keeps the latest visit to each of up to 500 distinct pages in local interface storage, shared across chats. URLs and titles may contain private information, including search terms. Loop skips URLs containing credentials and some common authentication parameters. It does not import other browsers’ history. Clearing the list leaves open tabs, their back and forward history, cookies and site data intact.

Click an HTTP or HTTPS link in a chat message to open it in a browser tab next to the conversation. Browser tabs share the Plan panel’s tab bar and resize handle. Each browser tab shows the current page title or the site address when the title is empty. The toolbar provides back, forward, reload and an option to open the current address in the system browser. A blue fill behind the address tracks the WebKit loading estimate on macOS. When no estimate is available, the blue band indicates an active load without a percentage. It stays still with reduced motion enabled. Opening a tab or using back, forward or reload shows the indicator immediately. It stays visible for at least 300 ms, then fills the address bar and fades out once loading finishes. Reduced motion skips the transitions. If a link finishes loading between status checks, the indicator appears when the address change is detected. Use Cmd-click on macOS or Ctrl-click on Windows to open a chat link in the system browser directly.

The native view uses WKWebView on macOS and WebView2 on Windows. The tabs share a browser profile separate from the Loop interface and the system browser. Use the system browser for downloads and sign-in flows that require a separate window. Each conversation keeps its open tabs while the desktop window is running. Switching conversations hides the tabs. Loop keeps up to five hidden browser views across conversations. Recently used pages resume with their navigation history. When the limit is exceeded, Loop releases the least recently shown hidden view. Its tab stays open and reloads the last known address when selected again, starting a fresh page and navigation history. Closing a tab or removing its conversation releases its browser view.

### Use the page in chat

When a visible label has no control in the snapshot, use `find` with `locator.text` alone. Text lookup checks standard and ARIA controls first. If none match, it looks for custom controls with a pointer cursor. Inferred controls are marked `interaction: "pointer"`. Click can scroll them into view through nested scroll containers and checks that the target is unobstructed before activating it. Use the file-input actions below when the page asks for an upload.

For an unlabeled target observed with `query`, pass a specific CSS selector as `locator: { selector: ".settings-toggle" }` to `find`. Selector lookup searches the top-level page. References support `click` and `hover`, and editable targets also support `fill`, `typeText` and `press`. Use a fresh reference from a unique match. Loop scrolls an offscreen target into view and checks that it is still the same element and is unobstructed before clicking or hovering. Use the dedicated file actions for file inputs.

Use `hover` with a fresh top-level control reference to reveal menus or buttons that depend on the pointer. The action moves the pointer and leaves clicking to a separate action. Find the revealed control again before clicking it. Chromium moves the pointer inside the page. The macOS WebView brings the visible Loop window forward before moving the system pointer. macOS Accessibility access is required. Other WebView platforms can use Chromium for hover.

Add `requireWebView: true` to the first browser call when the task must use the built-in browser. This pins the current run to WebView, including later calls that omit the option. If the WebView is unavailable, the call reports the reason. If the run has already selected Chromium, start a new run to require WebView. The saved browser settings still apply to future runs without this option.

Use `screenshot` to inspect visible page content such as a canvas preview. The capture contains the page viewport and returns a JPEG for an image-capable model. In Codemode, emit the image and finish the script so the model can inspect it before interacting. This works in macOS WebView and Chromium and uses browser approval. Screenshots emitted by Codemode enter the saved tool history.

```javascript
const result = await tools.browser({ action: "screenshot" });
image(result.content[0]);
```

If the built-in WebView clips a control inside a narrow panel, `tools.browser({ action: "zoom", scale: 0.75 })` shows more of the same page without reloading or opening a tab. Scale ranges from `0.5` to `2`, with `1` restoring 100%. Sandbox Desktop already renders a full desktop viewport and scales its live view proportionally, so page zoom is not needed there. The usual browser approvals apply. Take a fresh screenshot or find fresh controls after zooming.

Screenshots in macOS WebView, Sandbox Desktop, and Chromium can also take a color filter such as `color: { rgb: [220, 24, 66], tolerance: 30, minY: 0.85 }`. The metadata returns `colorPoint` for a matching visible span or `null` if none is found. Check that it belongs to the intended control. Pass the returned `regionId` as `point.regionId` and the same filter as `point.expectedColor` along with the exact point and screenshot ID. Loop checks the tab, address, capture dimensions, target color and pixels around the point. Unrelated changes such as a playing video elsewhere in the viewport do not invalidate that target.

For a visible control that DOM lookup cannot reach, also emit the screenshot metadata with `text(result.content[1].text)`. Inspect the image, then call `clickAt` with `point: { screenshotId, x, y }`. Normalize the coordinates against the image width and height with the origin at its top-left. Loop checks the viewport again after approval. Without a region ID it refuses the click if the full image or browser address has changed. A successful result confirms input dispatch. Check the page to verify the outcome. The macOS WebView activates the window before rechecking the screenshot, and requires Accessibility access. A hidden, minimized, or still-covered view cannot receive the click.

When a target is outside the viewport, pass its fresh `ref` to `scroll` to bring it into view through nested containers, then recapture the page. Use `deltaY` to scroll the page itself. Each scroll call accepts one of these options.

For an already open page, the agent can read the active tab or list and select a tab in the current chat. If an open request loses its confirmation, Desktop checks whether that chat already has the requested address active. The browser tool also verifies the active address on confirmation errors from older Desktop hosts. It does not replay the open request or use an older tab to satisfy an explicit new-tab request. If recovery fails, current hosts distinguish a missing chat binding from an invalid or missing tab reply.

`fill` can replace the contents of a writable `contenteditable` editor with plain text, including line breaks. It uses the WebView editing path so the page receives an input event. Read the resulting page to verify the editor accepted the text.

Use `typeText` with a fresh fillable `ref` and a non-empty `value` to type plain text into a custom editor that responds to browser input events. It focuses the field and inserts the text at the caret or replaces the selection. To explicitly position the caret, pass caret: "start" or caret: "end" to typeText or press with an editable reference. If a collapsed caret is inside a non-editable region of the editor, typing resumes immediately after that region. A missing or external selection, or a selection with an endpoint inside a non-editable region, requires repositioning the caret. It supports up to 2,000 characters, including line breaks where the field accepts them. Read the editor or preview afterward to verify the change.

After a known action, the agent can await a verification read in the same Codemode script, then return only the fields needed by the model. The model uses the user’s goal and observed state to choose the next action when the page presents an unexpected or ambiguous state. It repeats this sequence until it can verify the outcome or explain what blocked progress.

Each `snapshot`, `find`, or `query` call uses a 12-second budget across tab inspection, page reads, and retries. A newly opened tab can be inspected after the WebView commits its first navigation. Time spent waiting for approval is excluded. Reads stay on the approved tab and origin. Once the page is readable, `find` returns zero matches immediately when `wait` is omitted or `false`. With `wait: true`, control lookups repeat at progressively longer intervals within the same budget. For asynchronous updates, pass `waitForText` to `snapshot` with expected visible text.

An unmet wait throws by default. With `onTimeout: "return"`, an unmet `snapshot` text wait returns `timedOut: true` and `waitingFor`, plus a `page` preview with the title, URL and up to 1,000 characters of visible text when available. An unmet `find` with `wait: true` returns the same timeout fields and `controls: []`. Check `timedOut` before acting. A failed page read, changed tab or origin, or canceled call still fails.

Codemode lists `browser` by name. Call `describeTool("browser")` for its full instructions and argument schema.

Use `query` when the snapshot omits visual state such as textless grid cells or styled indicators. A CSS `selector` selects descendants of the page body or the first element matching the optional `scope`. Start with `:scope > *` to discover direct children. The response includes `elements` in DOM order with their tags, IDs and classes when present. Request `text`, viewport-relative `rect` or selected computed `styles` only when needed. The default limit is 32 elements and the maximum is 256. Narrow the selector or scope if the response reports `truncated: true`.

```javascript
const result = JSON.parse(await tools.browser({
  action: "query",
  query: { scope: ".grid", selector: ".cell", limit: 256, styles: ["background-color"] },
}));
return {
  colors: result.elements.map((element) => element.styles["background-color"]),
  truncated: result.truncated,
};
```

Pass `fields` to select the element fields you want. For example, `["classes"]` returns class information only. When present, `fields` replaces the default fields and the older `text` and `rect` flags. Use `fields: []` with `styles` to request styles alone.

A complete query returns a `queryId`. Pass it as `query.since` with the same query to request a smaller update. Use `elements` when present. Otherwise, check `baseQueryId` against the saved result and apply each `{ index, element }` in `changes` as a zero-based replacement. An empty `changes` array means the projected values stayed the same. A different page, missing baseline, changed set or order of elements, or a smaller full response yields a fresh `elements` array. A truncated result has no `queryId`. Use the latest ID in the next query.

Queries read rendered elements in the top-level document and return a bounded result. An absent scope or a selector with no matches yields an empty list. Invalid selectors fail with an error.

Use `press` with a standard DOM `key` value such as `"a"`, `"7"`, `"?"`, `"Tab"`, `"F12"`, or `"MediaPlayPause"`. `"Space"` is an alias for `" "`. Pass a physical `code` such as `"Numpad1"` or `"ShiftRight"` to distinguish key positions. For page shortcuts, pass `modifiers` such as `["Control"]` to set the corresponding event flags. The tool infers common physical codes from the US layout when omitted.

Supply a fresh control reference to focus it, or omit the reference to target the active page. `holdMs` holds one key for up to 2,000 ms and schedules automatic release. Pages receive synthetic DOM events. On a referenced writable editor, an uncancelled printable key or Backspace without Control, Alt or Meta also applies the corresponding WebView edit before keyup. To trigger autocomplete, press the trigger character on the editor, observe the suggestion menu, and refresh the editor reference before typing the search term. If the page cancels the key event or the WebView declines the edit, the result includes editStatus. Inspect the page to see whether a menu opened or the editor changed. Native browser and operating-system shortcuts require native input. Read the updated page to confirm the effect.

Use `find` with `locator: { role: "file" }` to discover hidden inputs used by custom upload buttons, including inside open shadow roots. Results describe accepted types, multiple-file support, and directory selection. The general `query` action filters file inputs out of its results.

- `setFiles` takes a fresh `ref` and up to eight user-specified absolute file `paths`, totaling up to 32 MiB. It shares the files with the active website under the session’s browser permissions. The approval includes the destination site and canonical paths. Use the system picker for larger files or directories.
- `chooseFiles` takes a fresh `ref`, opens the system picker and waits up to 60 seconds for the page to report selection or cancellation. If the operation times out, dismiss the picker if it is still open and check the page before trying again.
- `dropFiles` takes a fresh `ref` from `find` with `locator: { role: "dropzone", text: observedLabel }` and the same `paths` as `setFiles`. Use it when the site visibly invites file drops and has no relevant file input. It sends DOM drag events from an unobstructed point in the visible portion of the drop region so they can bubble to the site's drop handler. A label with pointer events disabled can use its hit-tested ancestor as the receiver. If the label is outside the viewport, Loop tries to scroll it into view and revalidates the target before dispatch. A `dispatched` result confirms event delivery. Check the page for a preview or progress before reporting acceptance.

A `selected` result confirms that files reached the input. The site may start an upload immediately. Check its preview, progress or confirmation before reporting that the upload finished.

A snapshot includes the current URL, page text, and temporary control references with available labels, icon or identifier hints, and expanded states. For a field marked `submittable`, `submit` invokes its same-origin GET form using the field’s fresh `ref`.

`find` returns only matching `controls`. Consecutive read-only finds on the same page keep up to 120 recent control references. After an interaction such as filling a field, find the next control again before using it. A full `snapshot` returns a `snapshotId`. Pass that ID as `since` on the next snapshot in the same document to receive `baseSnapshotId` and changed fields, or `unchanged: true`. `controls` in an update contains added or updated controls and `removedRefs` lists obsolete references. Unchanged controls keep their references, and a used reference is replaced on the next observation. An unknown ID or a new document returns a full snapshot. Omit `since` when the model needs full context.

Ask Loop to open a website in the current Desktop chat. It reuses the active browser tab or an existing browser tab in the chat. It creates a tab when none exists or when a separate tab is needed. You can also click a link in chat and ask Loop to summarize the page or interact with a control. With Read only or Workspace write, approve each open, read, click, fill, or scroll in chat. Full access authorizes these operations without prompting. Reading and interacting require the visible browser tab owned by that chat. Changing tabs or pages can invalidate a pending operation.

The agent calls `tools.browser({ action, ... })` inside [Codemode](../coding-agent/src/docs/codemode.md). A script can await several browser operations in sequence, with the session permission applied to each call. `open` takes an HTTP(S) `url` and navigates an existing tab when available. Pass `newTab: true` to keep the current page open separately. `snapshot` returns bounded page text and temporary control references. `click` takes a `ref`, and `fill` takes a `ref` and a `value`. Scroll takes a signed vertical `deltaY` in CSS pixels. Each interaction consumes the snapshot references, so take a fresh snapshot after it. Page content and tool results enter the conversation context when the model uses the tool. Password inputs require manual interaction. DOM queries cannot return canvas pixels or inspect cross-origin frames. Use a screenshot for visible canvas content.

```javascript
await tools.browser({ action: "open", url: "https://example.com" });
const page = JSON.parse(await tools.browser({ action: "snapshot" }));
return page.title;
```

Codemode starts a fresh JavaScript sandbox for each call. The open tab belongs to the Desktop chat and can be used by later scripts while visible. Browser scripts are available in execute mode.

### Background browser tasks

Open **Settings → Browser** to select **Built-in** or **Headless** as the global default for new tasks. Headless mode launches the installed Google Chrome or Microsoft Edge with a separate profile for each chat. The computer must stay awake and Loop must keep running.

Automatic switching is on by default. A WebView task can switch at the next browser call if the desktop is locked or its window or browser view stays unavailable. It stays in Chromium until the task ends, including after unlocking. Loop can reopen the last known page after checking navigation permissions. The two browser engines keep separate login and page state. Read a fresh snapshot after switching. If the preceding action may already have taken effect, or Loop detected unsaved form edits, verify the original page before continuing. Manual edits made directly in WebView may be unavailable after the switch.

A **Browsing** badge beside a chat in the sidebar marks its headless browser session. The right side of the chat header shows **Browsing** and a **Take control** icon until that chat’s browser session closes. When the side panel is open, these controls sit to the left of its divider. Click the icon when a tab is available to open the control dialog. When multiple tabs are available, choose a tab by its site. **Settings → Browser** lists Chromium sessions in a table with the user message that triggered browser use, tab count, state and idle countdown. Click the message to jump to it in the chat. Long user messages are shortened in the table. Hover over an action icon or focus it with the keyboard to see its label. **Take control** opens the live Chromium page for manual sign-in or other input. Close the chat dialog with **×** or **Escape** to resume browser automation on that page. In Browser settings, choose **Return control**. The Chromium preview supports clicking, dragging, vertical scrolling and basic keyboard input. Scrolling over the preview moves the webpage while the surrounding app stays in place. The preview pauses screenshots when the window is hidden and checks unchanged pages less often. Interacting with the page requests a fresh preview. If the preview cannot reconnect, choose **Retry** to request control again. The system file picker remains available in Desktop WebView. Chromium supports approved file uploads through the browser tool's `setFiles` and `dropFiles` actions.

Switching chats preserves each session. Five minutes after its last browser task settles, Loop closes the idle session and keeps supported login state for future tasks. Manual control suspends that countdown. When system memory is low, Loop can close the oldest idle Chromium session early while keeping its saved login state. Returning to a closed session requires opening a new page. **Close session** preserves saved cookies and site storage. **Clear this session’s site data** closes the selected session and removes its saved local browser data. Closing the final Chromium session also exits Chromium. A separate process owns the headless Chromium instance and checks its backend heartbeat every five seconds. If the backend stops responding for 30 seconds or disconnects, the owner gives it five seconds to save browser state before terminating Chromium. On macOS and Linux, a dedicated pipe starts the same grace period immediately when the development supervisor disconnects. The separate process also terminates a disconnected development worker if it still has not exited after ten seconds. On Windows, the backend forwards shutdown and the separate heartbeat check covers an unresponsive backend. An instance also expires after 30 minutes without browser operations or manual control heartbeats, even if a chat task never settles. During development, lifecycle diagnostics report the start trigger, exit reason and forced termination without recording page URLs or chat content.

### Sandbox Desktop sessions

Loop requests the same computer for a workspace, or for the chat when there is no workspace. Allocation failures, including capacity limits, are reported without selecting another desktop. A transient connection failure can retry the same allocation or status request once. Browser operations are never replayed on a transport failure. After a reported WebKit navigation timeout, Loop can confirm an existing tab at the requested address. Explicit new tabs require their own confirmation. A changed tab or site requires a fresh snapshot and approval for the new target.

Updated WebKit workers keep tabs available after a navigation timeout. Site sessions can still expire. Switching from Chromium to WebKit requires signing in again. Rebuild the sandbox API and worker images and rebuild retained computers with the updated image to apply worker changes.

Loop Desktop sends the device's current IANA time zone to the configured sandbox server when creating a computer and on each operation. The shared desktop clock and newly opened pages follow that zone with updated API and worker images. Existing tabs keep their original zone. Opening a page after a time zone change can create a new tab to preserve the current page. Older servers ignore the header.

Hover over the status badge or a toolbar icon, or focus it with Tab, to see its label. Click the status badge to take or return control. The pointer button also takes control and changes to a return arrow during manual control. The display button switches between adaptive and fixed sizing.

The connected viewer sends Loop's current light or dark theme to the XFCE panel and browser controls, including changes to the system theme in System mode. Websites control their own colors. The shared desktop follows the most recent viewer update. Browser operations release their agent lease on completion. If the desktop is busy, the visible viewer retries the latest display settings without taking control from another user.

The connected viewer adjusts the shared desktop resolution after you finish resizing the panel. Adaptive mode uses at most 1,024,000 pixels. Watch mode uses lower JPEG quality and the viewer privately caches successful JavaScript assets for five minutes. Choose 1280 × 800 for a fixed layout or expand the panel to fullscreen. The viewer scales the entire desktop proportionally. Very narrow or wide panels can still show margins because the display supports widths of 800–1920 and heights of 480–1920 pixels.

Use updated sandbox API and desktop images with the new Loop build. If resizing is unavailable, the viewer keeps scaling the current screen. Resizing affects everyone viewing the same desktop and invalidates previous screenshot coordinates.

When a browser task settles, Loop starts a five-minute idle countdown for its Sandbox Desktop session. Taking manual control suspends the countdown. Returning control restarts it when no browser work is waiting. After the countdown, Loop removes the session from its active list and releases any control lease it holds. Loop also removes stale entries when the sandbox is unavailable and clears idle entries when the browser mode or sandbox server changes.

## Local diagnostic export on macOS

The focused local main window exposes `window.__LOOP_DIAGNOSTIC_EXPORT__ === true`. After a user reviews the selected [diagnostics](../coding-agent/src/docs/diagnostics.md) and clicks Save, call `await window.__TAURI_INTERNALS__.invoke("save_diagnostics", { preview: { format, text } })` once. The Web caller must handle the result. The native command does not intercept Blob downloads. Clients without this capability keep their existing behavior.

Pass only `json` or `txt` and the exact displayed UTF-8 text, up to 1 MiB. Use a nonempty selection in server order, formatted with `JSON.stringify(rows, null, 2)` or `rows.map(plain).join("\n\n")`. Omit paths, URLs and filenames. [Desktop verification](src/diagnostic-export.ts) checks the preview against current local records before and after native confirmation. Refresh and review again if a record changes or expires.

The [native command](src-tauri/src/diagnostic_export.rs) defaults to Cancel. Save creates a new `loop-diagnostics-<uuid>.json` or `.txt` file with mode `0600` in the system Downloads directory. Symlinked directories and existing files are rejected. Saved copies remain outside automatic retention.

Desktop checks that the system temporary file is an empty, unlinked regular file with mode `0600` on the same volume as Downloads before writing any report bytes. The volume must support macOS file cloning, as on APFS. A different volume or unsupported cloning causes the save to fail. Closing the descriptor releases the anonymous file without deleting anything by name.

Only `saved` confirms that Desktop wrote and synced the preview and atomically published a new copy. Write, sync and clone failures leave no new report or staging entry in Downloads. Treat `cancelled` as a user decision and `failed`, rejected calls or unknown replies as unconfirmed. Never retry automatically or log report content.

## Runtime

On macOS 26 or later, Loop requires a field to declare one-time code support before macOS offers to fill codes from Mail or Messages. The chat composer is a regular text editor.

The sidebar Settings button opens a menu with Settings and Feedback. Settings opens a centered modal dialog with category navigation and a close button. Escape dismisses it and returns focus to its trigger. Conversation and sidebar state persist underneath. Feedback opens its link from the sidebar menu.

The session-list toggle sits at the panel's top-right corner when expanded and moves beside the macOS window controls on a circular background when collapsed. It follows the panel width when resized. During dragging, the panel edge, content and button follow the pointer immediately with a transparent resize target. The button position and list width and opacity animate during collapse and expansion. Collapsing hides both navigation and the session list, including the panel background, and expands the conversation into their space. Hidden controls leave keyboard navigation, and reduced-motion preferences disable the transitions.

The macOS window uses a transparent native frame clipped to a 28-point corner radius, with a 20-pixel inner panel radius and 8-pixel inset. AppKit retains the window shadow and traffic-light controls. Fullscreen uses square outer corners. This enables Tauri's macOS private transparency API and requires rebuilding and restarting the native app.

Wide-screen layout and surface styles are shared with the Web frontend. The 52-pixel macOS title bar aligns the window controls and panel toggle. The Loop heading labels the sidebar and Settings sits at its bottom. Sidebar rows use aligned insets and compact pagination controls. The message column and composer share an 860-pixel maximum width and 24-pixel side insets. On macOS, the session heading occupies the overlay title bar and supports inline renaming. The header uses an opaque workspace-colored backing, fading into messages below it across a 68-pixel overlay. Light mode uses a white workspace and composer with a near-white sidebar panel, a plain white border. Surrounding gaps share the workspace base color. Dark mode uses coordinated neutral grays. Reduced-transparency preferences use an opaque header and disable the fade transition. Header space supports window dragging, with reserved space for native window controls. The desktop grants dragging permission only to its own loopback origin.

The shell starts the packaged Node executable, waits for readiness, and opens the existing Web UI through a loopback gateway. A per-launch HttpOnly cookie authenticates the desktop window. The backend requires an additional per-launch secret. Remote access retains its existing device authorization.

For same-origin Remote Access management requests, the gateway forwards a single `loop_remote_control` cookie on POST and DELETE. The backend validates it before changing tunnel or device state. The desktop login cookie and unrelated cookies stay at the gateway.

The macOS Dock icon shows the unread count across unarchived chats in local projects and outside projects while Loop runs. The count follows session updates and clears when no unread chats remain.

The macOS message scrollbar starts below the 68-pixel title-bar fade. Its narrow thumb uses theme-aware colors and an inset from the window edge, keeping the full thumb visible and available for dragging.

Desktop uses the same data-root resolution as Web and CLI. LOOP_DATA_DIR overrides the default ~/.loop directory. Existing provider configuration, projects, settings and saved sessions are available through the shared backend contracts. The desktop-specific loopback port and window state live in the platform application-data directory. A persisted loopback port preserves desktop browser preferences, selected sessions and text drafts across restarts. Port conflicts fail startup. Image attachments held only in frontend memory should be sent before restarting.

Browser local storage is specific to each browser or desktop window. Running processes keep their own in-memory sessions and provider configuration. Restart Desktop after changing provider configuration through a separate Web process.

The desktop shares the core platform capabilities. Windows confined shell execution reports SANDBOX_UNAVAILABLE. Host Bash commands require an available Bash installation and the existing explicit permission flow. Windows task-tree cancellation requires platform validation.

## Updates

Packaged builds check for a new version at startup and every four hours. When one is available, a round download button appears to the right of Settings. Hover or focus it to see the version. Ignoring it leaves the current version running. Loop only downloads the version you click. If the offer changes before the click reaches the updater, click the new offer to proceed.

The button becomes a progress ring during download. Hover to see the percentage. When the total size is unknown, the ring spins unless reduced motion is enabled. If the download or signature verification fails, the tooltip shows the error and you can click to retry. After verification, Loop saves sessions, installs the update and restarts when idle. Running tasks, tool execution, questions and approvals delay installation. To interrupt tasks, click the button again and confirm. Loop blocks new local and remote requests while preparing to install.

The update service uses a dedicated desktop-stable GitHub Release containing stable.json. Versioned desktop-vX.Y.Z releases contain installers, update bundles and signatures. The stable manifest is uploaded after all platform artifacts are published and verified reachable. A matching npm version is required. Releases can resume a draft from the same source commit. Published versions remain immutable and the stable channel rejects version downgrades.

Unconfigured builds keep the update button hidden. Production configuration requires LOOP_UPDATER_URL and LOOP_UPDATER_PUBLIC_KEY at build time. The URL must use HTTPS. The updater validates downloads with the embedded public key.

## CI configuration

Manually dispatch Desktop to build unsigned test installers for all three targets. Download the artifacts from the workflow run. These builds use macOS ad-hoc signing and Windows unsigned executables, with update checks disabled. Test installers can be distributed through a separately labeled GitHub prerelease.

Push a vX.Y.Z tag to run the Release workflow. Its existing main-branch ancestry, version, changelog and verification checks apply to both npm and desktop releases. After npm publication and the application GitHub Release succeed, Release calls the reusable Desktop workflow to build installers for all three targets from the same commit and publish the desktop update. Tag releases currently use macOS ad-hoc signing and unsigned Windows executables. Operating systems may display security prompts. Update artifacts are signed with the Tauri key, and update checks are enabled. A failed desktop job can be rerun from that Release run. To recover after a workflow fix has merged, manually dispatch Desktop on main with publish_release enabled. This builds the current package version, requires main ancestry and its existing npm publication, and publishes the desktop update channel. Configure these repository values before the first release.

- Repository variable LOOP_UPDATER_PUBLIC_KEY contains the Tauri update verification key.
- Secrets TAURI_SIGNING_PRIVATE_KEY and optional TAURI_SIGNING_PRIVATE_KEY_PASSWORD sign update artifacts.

Optional platform certificate signing is available through pnpm bundle:release by omitting --no-platform-signing and restoring the certificate environment variables in the workflow. It requires the following configuration.

- macOS uses APPLE_CERTIFICATE, APPLE_CERTIFICATE_PASSWORD, APPLE_SIGNING_IDENTITY, APPLE_ID, APPLE_PASSWORD and APPLE_TEAM_ID for Developer ID signing and notarization.
- Windows uses WINDOWS_CERTIFICATE and WINDOWS_CERTIFICATE_PASSWORD for a CI-importable Authenticode certificate.

Keep signing material outside the repository. Preserve the update signing key across releases. Certificate-free tag releases require the Tauri update key and public key. The earlier manually dispatched test installers have update checks disabled and require a manual installation to move to an update-enabled release.

### Optional Gitee mirror

The [Sync Gitee workflow](../../.github/workflows/sync-gitee.yml) mirrors pushes to main, including merged pull requests. Start with an empty Gitee repository and keep GitHub as the sole writer. Set the Actions variables GITEE_USER to the Gitee account path and GITEE_REPO to the repository name alone. Store a token with repository push and release editing permissions in the GITEE_TOKEN Actions secret. Missing variables skip the job. A missing token fails a configured job.

Run **Sync Gitee** on main with a blank tag to initialize the branch or catch up after an outage. The workflow pushes main with its history and never forces changes. Issues, pull requests and other branches stay on GitHub.

The [application workflow](../../.github/workflows/release.yml) mirrors vX.Y.Z after GitHub publication. The [Desktop workflow](../../.github/workflows/desktop.yml) mirrors desktop-vX.Y.Z after successful publication. Both copy the tag, release title and notes with a link to the GitHub Release. Installers, npm archives, signatures and checksums remain on GitHub. The mirror leaves existing Gitee attachments untouched. Desktop updates continue to use GitHub.

To recover, run **Sync Gitee** on main with the exact published tag. Only stable releases with a commit on main qualify. Manual runs follow the same metadata-only policy. Transient failures retry twice per operation, with a 30-minute job limit.

## Verification

The npm distribution check accepts the shared browser interface chunk and checks the JavaScript for native client and updater references. It rejects desktop-only files and installer formats.

Run pnpm typecheck, pnpm check, and pnpm exec vitest run packages/desktop packages/web-ui/src/backend/server-maintenance.test.ts. After pnpm desktop:build, run pnpm exec tsx packages/desktop/scripts/smoke.ts. Set LOOP_TEST_CHROMIUM=1 when running Vitest with Chrome or Edge installed to include the real browser tests.

Run cargo test --locked from src-tauri after building resources. The native test launches the packaged backend and exercises maintenance and shutdown. Native installer execution and signed upgrades need each target operating system and valid signing configuration. Installation failures are reported after restarting the existing app when the platform installer permits recovery.

After bundling, run pnpm exec tsx packages/desktop/scripts/app-smoke.ts from the repository root. CI runs this check on all three targets to exercise native plugin initialization, packaged resource discovery, backend startup and clean shutdown.

## Browser actions and diagnostics

Browser actions use the session permission policy. An authorized click, coordinate click, Enter key or form submission runs directly without a browser-specific question or a delivery report. Check the account, destination and full draft before sending. Verify the result on the page. Never repeat a submission when delivery is uncertain.

When the browser detects a login requirement, verification challenge or access restriction, the task stops with an explanation. Resolve the issue in the browser before starting another task. Detection uses page text and URL patterns and may miss or misclassify pages.

For optional duplicate protection, supply submission with kind (message, post or comment), account, target and content on the final action. The browser tool reserves a digest of these fields and the origin under browser-submissions in the agent directory. Pending and confirmed attempts block the same declared submission across restarts. Ordinary actions without submission metadata do not use this ledger. Tool history may contain the draft.

Optional submission.checks accepts top-level CSS selectors for account, target, editor, control and receipt. The first four must identify unique visible elements. Automatic delivery verification requires a cleared editor and one matching outgoing receipt across two consecutive reads. A false deliveryVerified result means the outcome still needs inspection. It does not lock the session or open a question.

Open the connected desktop toolbar performance view to sample local UI frames for one second and request the last browser action and navigation durations. Local frame rate does not measure the remote video stream.

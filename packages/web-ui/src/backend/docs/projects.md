# Projects and Directories

Project registration maps a local directory to a workspaceId so the browser can create and restore sessions. Removing registration does not delete the directory or SDK conversation history.

## Project API

| Endpoint | Input and result |
| --- | --- |
| GET /api/workspaces | Return id, name, cwd, and accessible |
| POST /api/workspaces | Accept path and optional name; return the registered project |
| PATCH /api/workspaces/:id | Accept name and update the display name |
| DELETE /api/workspaces/:id | Remove registration; return 204 on success |
| POST /api/workspaces/:id/archive | Accept ids (session ID array) and archived (boolean); archive or restore the selection; return 204 |
| DELETE /api/workspaces/:id/archive | Accept ids; permanently delete only the selected archived chats; return 204 |
| DELETE /api/workspaces/:id/sessions/:sessionId | Permanently delete one chat belonging to the project, archived or unarchived; return 204 |

path must be an absolute directory. Registration resolves it with realpath and checks read/traversal permissions. The same directory or a symlink to it reuses the existing project. The default display name comes from the directory name. Listings retain unavailable directories with accessible set to false.

## Persistence and Concurrency

ProjectStore saves the project array to `<agentDir>/web-ui/projects.json`. Writes are serialized within the process, using a temporary sibling file and atomic replacement. Invalid content reports an error rather than being overwritten with an empty list.

SessionRegistry guards removal. Pending loading/creation, an active session, or unsaved history returns project_busy (409). New session operations are blocked during removal. Success disposes instances and clears sessionId-to-workspaceId mappings. Registering the same directory again exposes its existing SDK sessions.

Archive and restore check only selected sessions for active operations, pending approvals and unsaved history. Other chats can keep running. Pending project operations such as session loading or creation still block the request, and new project operations are blocked during the archive update. Every ID must belong to the project; an unknown ID returns session_not_found (404) without changing the archive. The request contains the exact IDs shown in the confirmation, so newly created chats are not silently included. GET /api/sessions?workspaceId=… returns unarchived chats with user messages, including live first runs; add archived=true to list archived chats, including older empty archives. Drafts without user messages are excluded from project archive selections. Direct session reads still work for archived IDs. Archived chats retain their history, titles, attachments and IDs; no model call is made by archiving or restoring.

The public coding-agent [SessionArchive](../../../../coding-agent/src/docs/session-archive.md) stores membership beside project history. It is independent of project registration, so removing and re-adding a directory retains archive membership. The Web bridge reuses one archive writer per canonical history directory. Invalid metadata or write failures reject without replacing history or partially archiving a batch.

Archive deletion uses the same busy-project guard. It rejects missing, foreign or unarchived IDs with session_not_archived (409) before deleting any selected history. Title work is drained first; selected cached controllers are disposed and their trace writers drained before deleting history and corresponding trace segments, payloads and manifests. Active trace writers in another instance or process reject deletion. Closed controllers are evicted even on failure so surviving history can be reloaded for a retry. Project files and unselected history/traces remain. Archive and restore preserve traces. Web submits each confirmed project's exact selection separately; an error stops later projects, refreshes lists, and leaves already completed projects deleted. See the SDK archive page for staging, rollback and crash limitations.

## Directory Selection API

Single-chat deletion uses the same lifecycle guard and staging operation as archive deletion, with no prerequisite archive step. Missing or foreign IDs return session_not_found (404). The endpoint never accepts a history file path and never deletes project files. Successful deletion drains title writes and disposes any loaded controller before releasing the project guard. Confirmation is owned by the Web UI.

| Endpoint | Behavior |
| --- | --- |
| POST /api/directories/pick | Return the system-selected path, or null on cancellation |

Selection opens a system folder picker on non-SSH macOS environments, with one window at a time. Request cancellation reaches the picker process; user cancellation returns null without registering a project. Unavailable pickers return native_unavailable (409); picker execution failures return native_unavailable (500). The picker only selects a folder; POST /api/workspaces registers it with an optional custom name after validation.

## Project Changes

Open **Changes** from the session side panel in Desktop or local Web. **Uncommitted** shows staged, unstaged, and untracked changes under the registered project folder. Filter by file path or select an entry to load its diff. The preview shows line numbers and syntax colors for supported source files. Drag the divider between panes or focus it and press Left or Right to resize the file list. The changed-file tree groups files by their project paths. Expand or collapse folders to browse. A file with changes in multiple layers has one row, with separate sections for each layer in its preview. The view refreshes on open and after the visible session finishes running. Use **Refresh changes** to update it manually. A clean workspace shows an empty preview and retains the file filter.

Use the scope menu to show **Uncommitted**, **Unstaged** (including untracked files), or **Staged** changes. **Committed** lists up to 30 recent commits affecting the project. Selecting a commit shows its files and diff against its first parent, or against an empty baseline for an initial commit. **Branch** shows committed changes since the merge base with the locally known default branch on origin, falling back to the configured upstream. **Pull requests** lists GitHub PRs associated with the current HEAD or opened from the current branch on origin. Select one to open it on GitHub. PR lookup requires a GitHub origin and an authenticated GitHub CLI on the backend. Only opening that submenu makes a GitHub request.

The read-only endpoints are GET /api/sessions/:id/project-changes and GET /api/sessions/:id/project-changes/diff. The commits and pulls subroutes serve the scope menu. For history, the list and diff endpoints accept a scope of branch or a full commit hash. For working changes, the diff endpoint takes a project-relative path and a layer (staged, unstaged, or untracked). Git must be available on the backend. Submodules show changes to the recorded commit. Open a submodule as a project to inspect its uncommitted files. Line counts and diffs use file contents without running Git filters. Binary files and diffs that exceed 256 KiB have a dedicated preview state. Line counts can be unavailable for binary or large untracked files. Remote clients cannot use these endpoints.

## Project Files

In a project chat on Desktop or local Web, open the right panel and choose Files. Expand folders to load their contents and select a file for a read-only preview. Choose **Load more files** to continue through a large directory. Use the divider to resize the tree or drag it past its minimum width to hide it. Reopening the tree restores the selected file, expanded folders, and scroll position.

The filter finds files by name or relative path, highlights matching segments, and shows a count for each ancestor folder. It lists up to 500 results and indicates when the scan is incomplete or there are more matches. Clearing the filter restores the browse position. While the Files tab is visible, press Ctrl+P or Cmd+P to focus the filter, Enter to open its top result, or Down to enter the tree. Up and Down move through rows, Left and Right navigate folders, and Home and End jump to the first and last visible rows. Use **Collapse all folders** to reset the tree or **Reveal in file tree** beside the preview header to focus the selected file. The breadcrumb can also locate visible parent folders. When space is limited, it replaces the middle directories with an ellipsis, keeping the first directory and filename visible. Hover over the breadcrumb to see the full path.

Text and code previews wrap to the available width as you resize the file tree. The **Wrap lines** button beside the file-tree toggle is on by default. Turn it off to scroll horizontally. Recognized source files show syntax highlighting for previews up to 64K characters. When highlighting is unavailable, the preview shows plain text and a notice. Use **Previous page** and **Next page** to read large JSON and JSON Lines files. The Artifacts button opens the chat's registered artifacts separately.

| Endpoint | Result |
| --- | --- |
| GET /api/sessions/:id/project-files | Return up to 2,000 entries, the current offset, and a truncation flag. An omitted or empty path lists the project root. Add the returned entry count to the offset to request the next page. |
| GET /api/sessions/:id/project-files/search | Match the q query against names and relative paths. Return up to 500 paths, the total matches in the index, and a truncation flag. An empty query warms the index. |
| GET /api/sessions/:id/project-files/preview | Return UTF-8 text, an image, audio, or video marker, or an unsupported or too-large state. For paged JSON or JSON Lines, pass the returned nextOffset as the offset query parameter to load the next page. |
| GET /api/sessions/:id/project-files/image | Stream a PNG, JPEG, GIF, or WebP preview. |
| GET or HEAD /api/sessions/:id/project-files/media | Serve audio or video with byte-range support for playback and seeking. |

Local file cards and document links send JSON by POST to `/api/sessions/:id/files/actions?path=...`. The action can be `list`, `open`, `reveal` or, on Windows, `choose`. An optional application ID on open must match a current system handler. File actions expand `~/` to the local home directory before checking the resolved path against the download roots. The endpoint verifies the assistant reference, rejects remote requests and accepts only supported document and media formats. See [message cards](../../frontend/docs/messages.md).

Local clients can POST a JSON path string to `/api/sessions/:id/project-files/open` for an assistant Markdown link in history or the current draft. Relative links use the session working directory. Directory targets launch the system file manager. Files, including those outside the project, return a resolved path and a session-scoped preview ID. Pass the ID as `link` to preview, image or media in place of `path`. Reopen the link after session reload or eviction from the 512 most recent files. Linked JSON up to 512 KiB loads in a single preview. Remote clients cannot open links through this route.

Ordinary project routes resolve the registered project from the session ID. Use the path query parameter for a slash-separated path relative to that project. Symlinks and special files are excluded. Directory pages sort folders before files and sort names within each group. Changes to the directory between page requests can shift entries. Search ranks filename prefixes first, then filename substrings, then path substrings. It skips directories named `.git`, `.next`, `.tools`, `coverage`, `dist`, `node_modules`, `target`, `vendor` at any depth. Those directories remain available in browse mode. The index is limited to 200,000 entries per project and holds up to two projects for 30 seconds, so recent filesystem changes may take up to 30 seconds to appear in new search requests. Each index reuses results for its 16 most recent search terms, including searches with no matches. Queries ignore case and surrounding whitespace. When a longer query contains a previous search term, Loop can narrow the search to those earlier matches and rank them again. It only uses complete match sets, so refining a search can still find files outside the first page. Refreshing or evicting the index clears those results. The search response is marked truncated when it omits matches or a directory could not be searched. JSON and JSON Lines previews page at up to 64 KiB per request. Other text previews are limited to 512 KiB and images to 8 MiB. Audio and video are limited to 512 MiB. Files uses built-in WebView or browser controls to play MP3, WAV, M4A, AAC, OGG, OGA, FLAC, MP4, WebM, MOV, and OGV when their codecs are supported. Playback pauses when the preview is hidden. These routes are available to the local client and reject remote clients. See the [route](../routes/project-files.ts) and [filesystem handling](../projects/project-files.ts).

## Boundaries

Folder selection accesses the server's local filesystem; it is not file upload or remote file management. A registered directory supplies the working directory and the managed session's workspace-write boundary; the [core permission policy](../../../../coding-agent/src/docs/permissions.md) enforces file and Bash restrictions. Folder selection itself remains a host operation. Session APIs accept project/session IDs, not arbitrary session file paths. Storage has no cross-process write lock; CLI and Web should not write the same session simultaneously.

## Source and Tests

- [Project routes](../routes/projects.ts) / [HTTP tests](../router.test.ts).
- [ProjectStore](../projects/project-store.ts) / [tests](../projects/project-store.test.ts).
- [SessionRegistry](../session-registry.ts) / [removal and load-race tests](../session-registry.test.ts).
- [Native picker](../directories/native-picker.ts) / [tests](../directories/native-picker.test.ts).

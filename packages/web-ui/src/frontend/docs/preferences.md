# Interface Preferences

The browser stores layout, language, theme, the chat send shortcut, and unsent drafts. The backend stores project registration, provider credentials, the default permission for new Web sessions, session pins, read receipts, and complete session history.

## Layout and Language

The Settings sidebar scrolls independently when the categories exceed the available height. Its thin scrollbar becomes more visible on hover. Use the up and down arrow keys to move within a group and Tab to reach the next group.

On wide screens, the panel's top-right button collapses the sidebar and its Settings footer. An open button remains at the conversation's top-left. The toggle supports keyboard focus, preserves sidebar contents and respects reduced-motion preferences.

The desktop sidebar defaults to 280px and can be resized between 240px and 420px by dragging its divider or using the left/right arrow keys while the divider has focus. At widths up to 767px, or up to 1024px with a coarse primary pointer, the conversation uses the full screen width. Use the folder button in the chat header to open the drawer. Its footer stays above the safe area while the list scrolls. Tab and Shift+Tab cycle through the drawer, including the open menu. Escape closes an open menu or project dialog first. Press Escape again to close the drawer and return focus to the folder button. Choosing Settings or Feedback dismisses both layers. If the window narrows while Settings is open, Close or Escape keeps the drawer closed and returns focus to the chat folder when available, even if you clicked the folder before opening Settings.

Wide-screen Web and Desktop share a flat rounded sidebar with 8px outer spacing, footer Settings, aligned list rows and a common 860px message/composer width. Light and Dark use shared surface colors. Native window controls and overlay title-bar spacing belong to the macOS desktop shell. Narrow screens retain the mobile drawer.

The sidebar shows the electric-blue Loop icon at 28px, the loading screen at 48px, and the empty chat greeting at 64px. React views use the shared [LoopIcon](../components/ui/LoopIcon.tsx) and supplied 256px PNGs to preserve the smooth gradient on high-density displays. The initial HTML placeholder uses the same assets and theme rules before application modules load. The loading icon sits 14px to the left of the localized loading text, set in medium-weight (500) 20px type, with the pair centered on screen. Light uses the approved charcoal tile with a white-to-blue mark; Dark uses a white tile with a charcoal-to-blue mark. Geometry, spacing and the blue endpoint stay the same. Explicit Light/Dark selections override the browser preference, while System follows live `prefers-color-scheme` changes through CSS. The images update without remounting or changing layout. These decorative images are hidden from assistive technology; nearby text provides the context. Browser favicons and Safari icons keep the standard [brand assets](../../docs/assets/loop-brand/README.md), independently of the in-app theme setting.

Click the sidebar Settings button to open the Settings and Feedback menu. Choose Settings to open a modal dialog above the current conversation. The workspace stays visible while Settings loads. The panel moves slightly into place as the backdrop dims, unless the system requests reduced motion. Close or Escape dismisses it and restores focus to the trigger. Drafts, attachments, scroll position and project expansion remain mounted. Feedback opens from the sidebar menu. Remote clients retain their Feedback menu.

Settings starts on **General**. Its navigation groups personal preferences, integrations, remote access and archived chats. Use Tab between navigation groups and Up/Down or Home/End within a group. All headings and controls follow the selected interface language. The menu supports arrow keys and Home/End. Escape, clicking outside or moving focus outside dismisses it. On wide screens, Tab also dismisses the menu. Escape returns focus to the gear. Remote clients retain Feedback without local configuration access.

On Desktop, **Settings → Browser → Browsing history** searches saved page titles and addresses. Choose a result to reopen it in the active chat or remove individual entries. **Clear browsing history** applies to the selected time range across all chats, including entries outside the current search. The options cover the last hour, 24 hours, 7 days, 4 weeks or all time. Clearing history requires confirmation and leaves cookies and site data intact.

The General panel starts with a General page heading and a General section heading. Rounded settings cards contain Permission, Language, and a send-shortcut switch. Permission selects Read only, Workspace write, or Full access for future Web sessions across all projects; existing sessions keep their saved permissions. Full access requires confirmation. The backend persists this preference independently of browser language and theme; see [permissions](permissions.md). In Chinese the headings read 通用, and the Language description reads 应用界面使用的语言.

**Archived → Archived chats** displays directly inside Settings, replacing the General → Manage dialog. All Settings sections fill the dialog content area. The right-hand content column is centered with an 800px maximum outer width and 32px side padding on desktop; narrow screens reduce that padding to preserve usable content space. Switching sections, including MCPs, Skills and configuration forms, keeps the panel size, position and navigation width stable. All section titles use the same horizontal inset, top position, typography and minimum heading height, including sections with adjacent actions. Chats are grouped by project with timestamps, counts, filters, Unarchive and confirmed delete actions. No search input is displayed. Open a chat to view it and close Settings. See [project actions](projects.md) for archive and removal behavior.

The dropdown supports **中文** and **English**, with a checkmark on the selected language. With no valid saved choice, initialization uses the first supported entry in the browser's language list, matching Chinese and English regional variants; if none match, it uses English. When the list is unavailable or empty, it uses the browser's single language value. Automatic matching does not save a preference. A manual selection is saved immediately and takes priority on later visits. Browser language changes are picked up on the next page load only when no manual choice exists.

Remote Access and MCP translations load with their settings and approval views. Each view loads both supported languages so switching languages needs no additional request for those labels.

Switching updates interface text and the page lang attribute without refreshing or interrupting generation. Model messages, tool output, and user input remain unchanged. History dates use the current language; saved conversation titles remain unchanged.

During development, Vite hot updates of the English or Chinese resource file refresh i18next's resource store and the visible translations without changing the selected language or reloading the page.

Open the dropdown with click, Enter, Space, or an arrow key. Use arrow keys or Home/End to navigate and Enter/Space to select. Escape closes the dropdown first; clicking outside or tabbing away also dismisses it. The panel closes with Home or Escape and returns focus to its opening control. Opening Settings focuses the selected category tab.

The send-shortcut switch starts off. Turning it on makes Return or Enter insert a new line. Press Command + Return to send on macOS and Ctrl + Enter on other platforms. It takes effect immediately and is stored locally across reloads.

## Feedback

Choose **Gear menu → Feedback**, marked with a paper-plane outline icon, to open a blank issue in the repository on GitHub in a new tab. The link selects the blank form without pre-filling the title, description, labels or issue type.

Feedback never submits an issue automatically or includes session history, logs, environment values or other local data. Write the title and description and submit on GitHub; GitHub may require its own sign-in. Remove credentials, personal data and private content from any added text or attachments.

## Appearance

Interface text uses a 13px base. Sidebar project names, session names and Settings use 13px, with 12px group labels and secondary text. Conversation header titles use 13px; messages and desktop input use 14px; settings and dialog headings use 18px. Markdown headings step from 22px to 12px. Mobile composer text remains 16px. Font families, weights, colors, icons and spacing are unchanged.

The Appearance panel displays its page heading above the Theme section.

In **Settings → Appearance**, the **Theme** section offers preview cards ordered **System**, **Light**, **Dark**. System uses a split light/dark preview; the selected card has an emphasized border and label. Cards are shown side by side on desktop and stacked when the content area is narrow. System is selected by default and follows the browser's preferred color scheme, including changes while the page is open. Light or Dark overrides that preference until System is selected again. Selecting a card applies immediately, persists across reloads and section switches, and does not reload the page or affect conversations and drafts. The radio group supports Tab, arrow keys, and Space.

The theme applies to the entire interface: sidebar, settings and project dialogs, conversation surfaces, inputs, menus, Markdown, and code highlighting. Native controls use the same color scheme. Both HTML entries apply the saved theme with a small synchronous head script and inline background/loading styles before body parsing, without waiting for application modules or external styles. This prevents a white refresh flash and keeps the loading placeholder centered while resources arrive. Missing, invalid, or unreadable values use System; unavailable storage does not prevent switching for the current page. React retains the same preference and theme colors after startup.

Theme colors use CSS `light-dark()` with `color-scheme`, requiring a modern browser (Chrome/Edge 123+, Firefox 120+, Safari 17.5+). Browser-managed System mode needs no JavaScript event listener.

## Debug

Local Web and Desktop development sessions expose **Settings → Debug → OpenUI DevTools**. The floating inspector is enabled by default. Switching it off removes the inspector immediately, and Loop remembers the choice for that browser origin. Release builds hide the Debug section and keep the inspector off regardless of any saved preference.

## Local State

All persistent browser keys use the `loop.web.` prefix and belong to the browser origin. Different ports or browsers do not share these browser preferences. The Permission default, session pins and read receipts are stored on the server and are shared by browsers using the same Loop server.

| State | Storage and restoration |
| --- | --- |
| browserHistory | Desktop stores the title, URL and last visit time for up to 500 distinct pages. Search terms may appear in saved URLs. |
| language | Restore a manually selected `en` or `zh`; missing, corrupt, or unsupported values use browser language matching |
| ctrlEnterToSend | Use Command + Return on macOS or Ctrl + Enter on other platforms to send from the editor when enabled. |
| openUiDevtools | Enable the floating OpenUI inspector by default in local development unless explicitly switched off |
| theme | Restore `light`, `dark`, or `system`; default to `system` |
| sidebarWidth | Restore a sidebar width within the allowed range |
| activeSession | Restore the selected session ID and its project ID; no title or open-session list is stored |
| expanded | Restore each project folder’s saved expansion state. Folders without a saved state start collapsed. |
| projectOrder | Restore the custom sidebar project order |
| drafts, draftProjects | Store unsent text and its project by session; retained when switching sessions |
| requests | Store unconfirmed text, images, requestId and streamId for manual retry |
| Unsent images | Memory only per session; retained across session switches, discarded on refresh |
| Session display snapshots | Memory only; reload from the backend after refresh |

Pins are optional pinnedAt timestamps in the session header and are shared across browsers using the same server; the UI combines pinned project summaries with pinned independent chats. Pins have no browser storage.

Unread is a boolean in the server's session header. The page renders that flag directly from session snapshots or list summaries. A read request carries the displayed message count to guard against stale requests; there is no read-position cache, separate receipt file or browser persistence. See [unread indicators](projects.md).

Existing drafts and unconfirmed requests are retained; select their session from the sidebar to continue. The drawer's open/closed state is temporary. Unavailable browser storage or failed writes do not interrupt chat, but the affected state cannot persist.

## Limits

Drafts and unconfirmed requests contain user input in local browser storage; they are not a backup of session history. There is no cross-device synchronization, custom color palette editor, or browser-storage management UI. API keys are not stored in these preferences; see [model settings](models.md).

## Source and Tests

- [AppShell](../components/layout/AppShell.tsx) / [tests](../components/layout/AppShell.test.tsx).
- [useSidebarWidth](../hooks/useSidebarWidth.ts) / [tests](../hooks/useSidebarWidth.test.ts).
- [useMobileDrawer](../hooks/useMobileDrawer.ts) / [tests](../hooks/useMobileDrawer.test.tsx).
- [Language initialization](../i18n/setup.ts) / [translation contract tests](../i18n/setup.test.ts).
- [Language matching](../i18n/language.ts) / [tests](../i18n/language.test.ts).
- [Settings panel](../components/settings/SettingsPanel.tsx) / [tests](../components/settings/SettingsPanel.test.tsx).
- [Navigation bar](../components/layout/NavigationBar.tsx) / [tests](../components/layout/NavigationBar.test.tsx).
- [Settings view state](../state/settings-store.ts) / [tests](../state/settings-store.test.ts).
- [Sidebar menu](../components/layout/SidebarMenu.tsx) / [tests](../components/layout/SidebarMenu.test.tsx).
- [Feedback issue link](../lib/feedback-issue.ts) / [tests](../lib/feedback-issue.test.ts).
- [Language dropdown](../components/settings/LanguageSelect.tsx) / [tests](../components/settings/LanguageSelect.test.tsx).
- [preferences](../lib/preferences.ts) / [tests](../lib/preferences.test.ts).
- [Appearance cards](../components/settings/AppearanceSettings.tsx) / [tests](../components/settings/AppearanceSettings.test.tsx).
- [Theme preferences](../state/theme-store.ts) / [tests](../state/theme-store.test.ts) / [theme colors](../theme.css).

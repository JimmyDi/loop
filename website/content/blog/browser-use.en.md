---

title: "How the browser tool works: turning page interaction into approvable actions"
summary: "Parameter validation, the observation loop, two runtimes, approvals, and recovery: how Loop’s browser tool turns page interaction into verifiable steps."
author: Di
category: engineering
publishedAt: 2026-12-09
draft: false
---

Loop’s browser tool lets a model open real pages, read their controls, click and fill fields. It does not treat a page as a coordinate plane that can be poked at will. Each step becomes a validated argument set, a control reference that is valid for one snapshot, and one explicit authorization. This article describes the structure, the trade-offs and the limits of that implementation.

The interface screenshots use fixed fictional session data rendered with Loop’s real frontend components. They contain no real site content, accounts or runtime data.

## 1. One tool, twenty-three actions

The model sees a single `browser` tool and selects behavior with `action`:

| Group       | Actions                                                                              |
| ----------- | ------------------------------------------------------------------------------------ |
| Navigation  | `open`, `back`, `forward`, `reload`                                                  |
| Observation | `snapshot`, `screenshot`, `find`, `query`, `list`                                    |
| Interaction | `click`, `clickAt`, `hover`, `fill`, `typeText`, `press`, `submit`, `scroll`, `zoom` |
| Files       | `setFiles`, `dropFiles`, `chooseFiles`                                               |
| Tabs        | `select`, `close`                                                                    |

Folding the actions into one tool has three direct consequences. The registry exposes one name, so the model never has to choose between similar tools. Approval is generated per action, so the interface can say "Click a browser control" instead of "use the browser". Validation lives in one place, so preconditions are checked consistently. The cost is a long description and a schema that has to express navigation, input and upload in a single shape.

## 2. Arguments pass a schema before anything runs

Arguments are validated by a strict object schema, and unknown fields are rejected. Several constraints are deliberate:

- `url` accepts HTTP and HTTPS only; addresses carrying a user name or password are rejected.
- `value` is capped at 2000 characters and `paths` at eight absolute paths.
- `ref` must match a 36-character hexadecimal prefix plus an index: a control identifier minted for one snapshot.
- `point` uses normalized coordinates from 0 to 1 and is bound to a `screenshotId`.
- `scale` accepts 0.5 to 2 for page zoom in the built-in WebView.

Beyond the schema, actions carry preconditions. `fill` and `typeText` require an editable control, `submit` requires a field whose form is supported, `setFiles` requires an actual file input, and `dropFiles` requires an observed visible drop region. These checks run before execution, and their errors state what to look for next.

## 3. Observe, ground, act

The model does not guess a page’s structure. It takes a snapshot, receives control references from that snapshot, and acts through a reference. One successful interaction invalidates every current reference, so the model has to observe again.

The reason is layout drift between calls. Invalidating references turns "click the old coordinates of a moved control" into an explicit error instead of a silent misclick. To reduce round trips, the tool offers three observation channels:

- `snapshot` returns page context and controls, and accepts a previous snapshot ID through `since` to return only changes.
- `find` locates controls by role, text or an observed CSS selector, optionally waiting for the condition to appear.
- `query` reads rendered DOM nodes by CSS selector and can return only selected fields, bounds or computed styles.

![Three consecutive browser calls in one task with arguments and results expanded: opening a pricing page, locating a control by text, and clicking the referenced control](./tool-calls-en-light.webp)

The figure expands three calls into argument and result columns. The `find` result carries a `ref` and a `snapshotId`, and the `click` that follows reuses that `ref`. This is the origin of a rule the tool description repeats: never reuse a reference captured before another interaction.

Inside Codemode, an action and its verification can share one script, and the model returns only the fields it needs:

```ts
const found = JSON.parse(
  await tools.browser({
    action: "find",
    locator: { role: "tab", text: "Billed monthly" },
    wait: true,
  }),
);

if (found.controls.length !== 1) return found;

const clicked = await tools.browser({ action: "click", ref: found.controls[0].ref });
return { clicked, snapshot: JSON.parse(await tools.browser({ action: "snapshot" })).controls };
```

## 4. Screenshots as a visual fallback

When a control cannot be described through the DOM, such as a canvas, a chart preview or a custom-painted region, the model can request a screenshot. The result is an image content block plus metadata, so the selected model must accept image input. Otherwise the call fails instead of returning a picture the model cannot read.

Clicks that start from an image use `clickAt`: coordinates are normalized against the image and travel with a screenshot identifier, which hashes the tab, the address and the image data. Once the page changes, old coordinates no longer apply. The macOS built-in WebView additionally supports a color filter that locates a visible region by tolerance and an optional minimum vertical position, which is how the tool checks that a point still belongs to the intended control.

## 5. Two runtimes

Two runtimes back the same actions, and switching between them does not change how the tool is called.

**The built-in WebView** renders every tab as a web view inside the application, so the user always sees what is happening and can take over at any time. Because the page sits on the desktop, this runtime also offers page zoom, hover, and image-based clicks. Those capabilities depend on the WebView itself; on other platforms they fail with a message that points to Chromium.

**Headless Chromium** is driven from the desktop process through playwright-core, using the Google Chrome or Microsoft Edge installation on the machine. Sessions appear in the Browser settings page with their originating user message, tab count, status and actions. A user can take control, close a session, or close it together with its saved site data.

![Browser settings with the default mode, the automatic headless fallback, and two headless sessions with their status and actions](./browser-settings-en-dark.webp)

The default mode only affects new tasks. The automatic switch addresses a different problem: when the built-in browser is locked or hidden and therefore unavailable, a task can continue in headless mode instead of stopping. When a run must stay inside the application’s browser, the first call can pass `requireWebView`; an unavailable WebView then fails the call rather than quietly falling back.

## 6. One authorization per action

The browser tool uses the permission system’s one-time approval. Restricted presets ask for every action, while Full access authorizes automatically. The approval card shows the action reason, the origin and the arguments, waits up to 120 seconds, and accepts only a single-operation allowance.

![Approval card for a browser action showing the action reason, origin, arguments and the two decisions](./approval-en-light.webp)

Approval happens before the action executes and is bound to one specific call. After switching from the WebView to headless mode, the tool requires a fresh snapshot before any interaction, because the page instance changed and the old references and coordinates no longer hold. Plan mode permits observation only, so calls that modify the page are rejected.

## 7. Failure and recovery

Uncertainty in page interaction comes mostly from waiting. A few rules in the implementation address it:

- Observation calls have a twelve-second budget, poll from 200 milliseconds with backoff up to one second, and retry only a whitelist of transient errors.
- With `onTimeout: "return"`, an unmet wait returns a timeout marker plus whatever text or control list is available, so the script decides whether to continue.
- A failed `open` checks tab listing and the snapshot first instead of replaying the request, because the target may already be open.
- Taking over aborts the running automation, and the next call returns an error asking for a fresh page read.
- Headless sessions close five minutes after the task settles, cleanup is capped at five seconds, and a separate guardian process covers the case where the backend exits or stays inactive for thirty minutes.

## 8. Current limits

- The tool is registered only in Loop Desktop. A standalone Web UI server has no browser bridge and therefore does not expose it.
- Screenshots cover the current viewport only; there is no full-page stitching.
- Control lookup covers same-origin frames; controls inside a cross-origin frame cannot be acted on directly.
- Uploads require absolute local paths chosen by the user; the tool does not pick files on its own.
- Sign-in, CAPTCHA and password entry are not handed to the model. The user completes them before the task continues.

These limits are part of the current interface rather than gaps waiting to be filled. They keep `browser` a tool that assumes a user is present and every step can be checked, instead of a background scraper.

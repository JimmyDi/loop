---

title: "How Loop and loop-sandbox work together: persistent sandboxes and the virtual desktop"
summary: "Dual integration channels, Echo persistent containers, dual VNC pipelines, first-frame WebSocket authentication, lease handoff, and pointer calibration in Loop’s sandbox virtual desktop."
author: Di
category: engineering
publishedAt: 2026-12-14
draft: false
---

Running shell commands inside an isolated container is straightforward. Embedding a live Linux desktop and a real browser from that container directly into a chat workspace—while letting a user watch in real time, take over keyboard and mouse control, and hand control back to the agent—requires tighter boundaries.

Loop splits the problem across two independent services. **Loop** owns the agent loop, approvals, conversation history, and frontend workspace; **loop-sandbox** owns Docker lifecycle management, network isolation, persistent volumes, and the Linux desktop stack. Neither shares a process with the other, and worker containers never publish host ports. This article explains how the two collaborate and how the virtual desktop is built.

The interface screenshots use fixed fictional session data rendered with Loop’s real frontend components. They contain no real site content, accounts, credentials, or runtime data.

## 1. Two channels and clear ownership

Loop communicates with `loop-sandbox` over two complementary channels depending on the workload:

```text
Loop Frontend (Web / Desktop UI)
  ├── Chat & Workspace Panel ──► SandboxDesktopPanel (same-origin iframe)
  │                                  │ HTTP assets + WS /api/sandbox-desktop/{id}/stream
  ▼                                  ▼
Loop Backend (web-ui + desktop/sandbox-host)
  ├── Streamable HTTP MCP (/mcp/) ──────────────► loop-sandbox Controller
  │     read_file / write_file / edit_file /         │  Auth, bindings, leases,
  │     exec / get_process / cancel_process          │  operation journal, WS bridge
  └── Echo HTTP & WS API (/echo/computers/*) ───────►│
                                                     ▼ (dedicated Docker bridge, no host ports)
                                                 Docker Worker / Desktop Container
                                                   ├── /workspace & /home/worker (named volumes)
                                                   ├── Xvfb :99 + Xfce4 + Chromium (Playwright)
                                                   ├── x11vnc :5900 -> websockify :6080 (control)
                                                   └── x11vnc -viewonly :5901 -> websockify :6081 (watch)
```

| Channel     | Endpoint                                  | Workload                                                    | Lifecycle model                                                   |
| ----------- | ----------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- |
| Session MCP | `POST /mcp/` (with `Loop-Session-Id`)     | Isolated file edits and shell execution                     | Lazily allocated disposable containers, reaped on idle or max age |
| Echo API    | `/echo/computers/*` and `/desktop-stream` | Persistent workspaces, headed Chromium, and virtual desktop | Named volumes retained; idle instances stop instead of deleting   |

Code execution connects through Loop’s MCP manager and is discovered on demand inside Codemode. When a user selects **Sandbox** as the browser mode in Loop Desktop, the desktop host routes calls from the existing [`browser` tool](blog/browser-use/) through `SandboxEchoClient` into the Echo API.

Connection settings are resolved in a fixed precedence order without exposing plaintext secrets to the browser UI:

1. URL and token saved in Loop Browser settings (`sanitizeBrowserSettings` strips the token and sends only `hasToken` to the frontend).
2. Process environment variables `LOOP_SANDBOX_URL` and `LOOP_SANDBOX_TOKEN`.
3. `<agentDir>/sandbox-connection.json`.
4. Local credential files (`LOOP_SANDBOX_CREDENTIALS_FILE`, `~/.loop-sandbox/credentials.json`, and sibling checkout fallbacks).

## 2. Echo persistent computers and container isolation

The virtual desktop runs on an Echo persistent computer rather than a disposable tmpfs worker. Four properties distinguish it:

- **Idempotent workspace reuse**: Loop hashes `workspace:<id>` (falling back to `session:<id>`) with SHA-256 to build a deterministic `request_id` for `POST /echo/computers` with `desktop: true` and `idle_seconds: 1800`. Reusing the ID returns the same computer; if the four-computer capacity limit is reached, Loop reuses an existing desktop computer and binds the chat via `PUT /echo/computers/{sid}/bindings`.
- **Named volumes on a read-only root**: `/workspace` and `/home/worker` are backed by dedicated Docker named volumes while the container root filesystem remains `read_only=True` and `/tmp` uses a 512 MiB `tmpfs`. Project files and the Chromium profile survive restarts without making system paths writable.
- **Least privilege and offline-by-default networking**: Containers run as the non-root `worker` user with `cap_drop=["ALL"]`, `no-new-privileges:true`, and `init=True`. Desktop containers default to 4 GiB RAM, 2 vCPUs, 512 PIDs, and 1 GiB `/dev/shm`. Each computer gets its own Docker bridge network with `internal=True` by default (outbound access disabled) and zero published host ports; only the `loop-sandbox` controller joins that bridge.
- **Generations and durable journaling**: Every actual container start increments `generation`. Each `POST /echo/computers/{sid}/operations` request carries `request_id`, `generation`, `actor` (conversation, agent, and execution IDs), and `lease_id`. Both controller and worker journal dispatches before execution so identical retries return the original result while stale cross-reboot calls are rejected.

## 3. Inside the virtual desktop container

The desktop image layers a lightweight X11 desktop and VNC stack onto the base worker image: `xvfb`, `xfce4`, `x11vnc`, `novnc`, `websockify`, `xdotool`, `scrot`, and `dbus-x11`.

`desktop-entrypoint.sh` boots five pieces in sequence:

```sh
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp &
# Wait for :99 via xdotool getdisplaygeometry
dbus-run-session -- startxfce4 &
x11vnc -display :99 -localhost -nopw -forever -shared -rfbport 5900 &
websockify --web=/usr/share/novnc 6080 localhost:5900 &
x11vnc -display :99 -localhost -nopw -forever -shared -viewonly -rfbport 5901 &
websockify 6081 localhost:5901 &
uvicorn loop_sandbox.worker.app:app --host 0.0.0.0 --port 8000 --workers 1 &
```

Three design choices anchor this layout:

1. **Fixed 1280×800×24 framebuffer without X11 TCP**: A fixed screen size keeps screenshots, visual coordinates, and browser window geometry predictable. `-nolisten tcp` restricts the X server to local Unix sockets inside the container.
2. **Dual `x11vnc` and `websockify` pipelines**: Port `5900 → 6080` serves interactive RFB control and noVNC static files, while `5901 → 6081` runs `x11vnc -viewonly`. Enforcing read-only observation at the VNC server process guarantees that a watch stream cannot inject input even if a client ignores `rfb.viewOnly = true`.
3. **Loopback-only VNC bindings**: Both `x11vnc` processes bind to `-localhost` so nothing on the container bridge can talk raw RFB directly; every stream must traverse `websockify` behind the controller’s authentication and lease checks.

## 4. Three-hop stream bridging with no browser credentials

Embedding the virtual desktop in the chat workspace must satisfy two constraints at once: smooth live viewing and takeover for the user, and zero exposure of `loop-sandbox` bearer tokens or internal container ports to the frontend.

Loop bridges the stream across three hops:

| Hop                          | Component                                          | Responsibility                                                                                                         |
| ---------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Same-origin panel and iframe | `SandboxDesktopPanel.tsx`                          | Renders `/api/sandbox-desktop/{sessionId}/viewer?mode=watch\|control` and tracks stream state over `postMessage`       |
| Loop HTTP and WS proxy       | `sandbox-desktop.ts`, `sandbox-desktop-upgrade.ts` | Authorizes Loop requests, serves a CSP-locked noVNC page, proxies assets, opens upstream WS, and sends the auth frame  |
| Controller router and guard  | `desktop_stream.py`                                | Verifies Origin, token, and human lease; routes to worker port `6081` or `6080`; terminates the stream on lease expiry |

Three implementation details keep this bridge safe and reliable:

- **First-frame JSON authentication instead of URL tokens**: Browser WebSocket handshakes cannot attach custom `Authorization` headers, and putting bearer tokens in query strings leaks them into logs and history. After opening `/echo/computers/{sid}/desktop-stream` with the `binary` subprotocol, Loop’s backend sends an initial JSON frame—`{"token":"...","mode":"watch"}` for viewing or `{"token":"...","lease_id":"..."}` for control. Any client RFB frames arriving before the upstream socket opens are queued in Loop’s backend (up to 32 frames) and flushed in order once authenticated.
- **Server-enforced lease deadlines**: `desktop_stream.py` runs three concurrent coroutines per connection: `to_worker`, `to_client`, and `deadline`. In control mode, frames check the active `human` lease, and `deadline` polls computer state and lease validity every second. The moment control is released or expires, the controller closes the socket.
- **Strict CSP and same-origin isolation**: Loop’s `/viewer` endpoint sets `Content-Security-Policy` with `frame-ancestors 'self'` and `connect-src 'self' ws: wss:`. noVNC modules such as `core/rfb.js` are proxied through Loop and the controller from worker port `6080`, with traversal and extension checks on the controller. The parent panel accepts `postMessage` events only when `event.origin === window.location.origin` and `source === "loop-sandbox-desktop"`.

![Loop chat workspace alongside the Sandbox Desktop panel in read-only watch mode, displaying the green status dot, Take control button, and the containerized Xfce4 and Chromium desktop](./virtual-desktop-watch-en-light.webp)

_While the agent drives the `browser` tool, the workspace panel embeds the read-only desktop stream (`:6081` view-only VNC pipeline) inside a same-origin iframe, reporting Watching live (read-only)._

## 5. Exclusive leases and human takeover

When an agent and a user share one X11 screen, concurrent mouse movement or focus changes corrupt both automation and manual work. `loop-sandbox` coordinates access with a single-holder lease:

- **Agent and human leases**: Loop acquires an `agent` lease bound to `executionId` (180 seconds, renewed automatically when fewer than 30 seconds remain). Clicking **Take control** requests a `human` lease (600 seconds). Only one lease can be active on a computer at a time.
- **Pause rather than fight**: During takeover, `SandboxDesktopHost` cancels the idle timer, releases any `agentLease`, acquires `humanLease`, and switches the iframe to `mode=control` on port `6080`. If the agent issues another browser action while the user is in control, `waitWhileHumanControls` suspends the call (still honoring `AbortSignal`) instead of stealing focus.
- **Automatic release on exit**: Returning control, hiding the desktop panel, or unmounting the component triggers `/api/sandbox-desktop/{sessionId}/release`, which drops the `humanLease`, wakes every waiting agent call, and returns the panel to read-only `mode=watch`.

![Sandbox Desktop panel during human takeover with an orange status indicator, Controlling desktop status, Return control button, and interactive VNC control stream](./virtual-desktop-control-en-light.webp)

_Clicking Take control releases the agent lease, acquires a `human` lease, and reconnects the iframe to the interactive `:6080` stream; queued agent actions wait until Return control is clicked._

- **Snapshot-bound raw desktop input**: Beyond browser actions, Echo exposes X11 primitives (`screenshot`, `click`, `type`, `keypress`, `scroll`). `worker/desktop.py` mints a unique `screenshot_id` per `scrot` capture and requires every `xdotool` input to present and consume the latest ID. Handoffs and browser operations invalidate the current ID so the model cannot click blindly against a stale frame.

## 6. Same browser tool, headed Chromium, and X11 pointer calibration

From the model’s perspective, the built-in WebView, local headless Chromium, and the sandbox virtual desktop expose the exact same `browser` tool and approval contract. `headless-browser.ts` simply routes calls to `SandboxDesktopHost` when `mode === "sandbox"` and `requireWebView` is not set.

Inside the desktop worker, two mechanisms bridge Loop’s browser layer to the visible desktop:

1. **Persistent headed Chromium**: When `ECHO_DESKTOP=1`, `worker/browser.py` launches Playwright with `headless=False`, `--start-maximized`, and `viewport=None`, storing the browser profile in `$HOME/.echo/browser`. Before launch it cleans stale `SingletonLock`, `SingletonCookie`, and `SingletonSocket` files and updates Chromium preferences to disable password prompts, translation bars, and crash-restore bubbles.
2. **Reused page scripts plus live X11 pointer calibration**: DOM observation (`snapshot`, `find`, `query`) and form actions execute Loop’s existing browser page scripts via `evaluate`, keeping Loop’s URL allowlist checks and same-site navigation retry behavior intact. For `hover` and `clickAt`, however, computing `window.screenX + x` alone drifts because of Xfce4 titlebars, window borders, and tab strips. `_desktop_screen_point` sends a probe `xdotool mousemove --sync` to the estimated screen position, captures the actual `(clientX, clientY)` delivered to a page `mousemove` listener, computes the exact offset `(dx, dy)`, and applies the calibrated coordinate before sending the real X11 move or click.

```python
# Calibration step in worker/browser.py
dx = round(target_x - float(observed["x"]))
dy = round(target_y - float(observed["y"]))
calibrated_x, calibrated_y = sx + dx, sy + dy
```

This single-round calibration avoids brittle hardcoded window-manager insets while delivering genuine X11 pointer events to hover menus, custom canvases, and interactive web apps.

## 7. Idle timeouts, health probes, and transparent wake-up

Persistent desktops need to release host resources when unused without breaking conversations when a container wakes back up. Both layers cooperate:

- **Two-tier idle handling**: When a chat turn settles (`taskSettled`), Loop immediately releases `agentLease` and starts a five-minute session idle timer (paused during human takeover). Expiry only drops Loop’s in-memory session entry; it never destroys the container. On the `loop-sandbox` side, idle reaping (1800 seconds as requested by Loop) runs `docker stop` while keeping `/workspace` and `/home/worker` volumes intact.
- **Deduplicated health probing**: Reading browser sessions triggers `syncHealth`, which groups sessions sharing the same `(baseUrl, sandboxId)` into a single `GET /echo/computers/{sid}` probe throttled to once every three seconds with a two-second timeout. If the sandbox server shuts down or stops the desktop, stale session entries are dropped automatically.
- **Automatic recovery on wake**: When an agent action, human takeover, or watch stream hits a recoverable error (`Running desktop required`, `Desktop lease missing or expired`, `Sandbox is not running`, or a `generation` mismatch), `recoverEntry` starts the stopped computer via `POST /echo/computers/{sid}/start` (falling back to `ensureDesktopComputer`), updates `sandboxId` and `generation`, rebinds the conversation, re-acquires the lease, and retries once.

## 8. Current boundaries and limits

This architecture targets single-user local machines or personal Linux VMs, with explicit boundaries:

- **Not multi-tenant isolation**: Standard Docker containers share the host kernel, and the controller holds Docker socket authority. It is not meant for public multi-tenant execution.
- **Offline by default, unrestricted when enabled**: Worker networks default to `internal=True`. Setting `ALLOW_EGRESS=1` enables outbound access for the entire worker, including shell commands, without domain allowlists or cloud-metadata filtering.
- **Leases coordinate GUI access, not hostile shell code**: Leases prevent accidental agent/human contention on the desktop. Arbitrary shell commands inside the same container can still access X11, `/home/worker` browser profiles, and the container’s transport token.
- **Capacity and state limits**: Up to four Echo computers can exist concurrently. Stop/start preserves `/workspace` and `/home/worker` (including Chromium sign-ins) but not process memory or open tab state. The desktop image is currently built locally with `make desktop` rather than pulled from published release images.

Each building block in the virtual desktop is standard Linux tooling. What makes the integration hold together are the boundaries around them: zero published container ports, no sandbox tokens in the browser, VNC-level separation between watching and controlling, and exclusive leases that let an agent and a human share one screen cleanly.

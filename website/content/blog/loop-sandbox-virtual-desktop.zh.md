---

title: "Loop 与 loop-sandbox 如何协作：持久化沙盒与虚拟桌面的实现"
summary: "从双通道协作、Echo 持久化容器、双管线 VNC 桌面栈、首帧鉴权流桥接到租约交接与坐标校准，拆解 Loop 如何安全驱动远端虚拟桌面。"
author: Di
category: engineering
publishedAt: 2026-12-14
draft: false
---

让智能体在隔离容器里跑命令并不难，难的是把容器里的图形桌面和真实浏览器无缝接回对话界面，同时让用户随时旁观、接管并把控制权还给智能体。

Loop 把这件事拆成两个独立边界：**Loop** 负责模型循环、权限审批、会话历史与前端工作区，**loop-sandbox** 负责 Docker 生命周期、网络隔离、持久化工作区与 Linux 桌面栈。两者之间不共享进程，也不把容器端口直接暴露给浏览器。本文说明这套协作协议以及虚拟桌面的完整实现。

文中的界面截图使用固定的虚构会话数据渲染 Loop 的真实前端组件，不包含真实网站内容、真实账号、密钥或运行时数据。

## 1. 两条协作通道与职责边界

Loop 和 `loop-sandbox` 之间有两条互补通道，各自面向不同任务：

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

| 通道     | 协议入口                                 | 适用场景                               | 生命周期模型                       |
| -------- | ---------------------------------------- | -------------------------------------- | ---------------------------------- |
| 会话 MCP | `POST /mcp/`（带 `Loop-Session-Id`）     | 隔离文件读写与 Shell 命令执行          | 懒分配一次性容器，空闲或超时后回收 |
| Echo API | `/echo/computers/*` 与 `/desktop-stream` | 持久化工作区、有头 Chromium 与虚拟桌面 | 独立命名卷持久化，空闲时仅停止容器 |

代码执行通过 Loop 的 MCP 管理器接入，工具经由 Codemode 按需发现和调用；而当用户在浏览器设置中选择 **Sandbox** 模式时，Loop 桌面宿主会把现有的 [`browser` 工具](blog/browser-use/)调用直接路由到 `SandboxEchoClient`，由 Echo API 驱动远端虚拟桌面中的浏览器。

连接配置按以下优先级解析，且永不向前端暴露明文密钥：

1. Loop 浏览器设置中保存的 URL 与 Token（返回前端时经 `sanitizeBrowserSettings` 脱敏，只保留 `hasToken` 标记）。
2. 进程环境变量 `LOOP_SANDBOX_URL` 与 `LOOP_SANDBOX_TOKEN`。
3. 数据目录下的 `<agentDir>/sandbox-connection.json`。
4. 本机凭据文件（`LOOP_SANDBOX_CREDENTIALS_FILE`、`~/.loop-sandbox/credentials.json` 等）。

## 2. Echo 持久化计算机与容器隔离

虚拟桌面跑在 Echo 持久化计算机上，而不是传统的一次性临时容器。两者在存储和生命周期上有本质差异：

- **按工作区幂等复用**：Loop 以 `workspace:<id>`（无工作区时退回 `session:<id>`）的 SHA-256 哈希构造 `request_id`，调用 `POST /echo/computers` 请求 `desktop: true`、`idle_seconds: 1800`。同一请求 ID 返回同一台计算机；若达到 4 台容量上限，则复用已有运行中或未销毁的桌面容器，再通过 `PUT /echo/computers/{sid}/bindings` 绑定当前会话。
- **持久化卷 + 只读根文件系统**：容器把 `/workspace` 和 `/home/worker` 挂载为独立 Docker 命名卷，而根文件系统保持 `read_only=True`，`/tmp` 使用 512 MiB `tmpfs`。这样既能保留项目文件与浏览器登录配置，又限制了对系统目录的篡改。
- **最小权限与默认离线网络**：容器以非 root `worker` 用户启动，执行 `cap_drop=["ALL"]`、`no-new-privileges:true` 与 `init=True`；桌面实例默认配额为 4 GiB 内存、2 vCPU、512 PIDs 与 1 GiB `/dev/shm`。每个实例拥有独立 Docker 桥接网络，默认 `internal=True` 完全禁用出网，且不向宿主机发布任何端口，只有 `loop-sandbox` 控制器加入该网络进行转发。
- **代际号与操作日志**：容器每次真实启动都会递增 `generation`。Loop 发送的每次 `POST /echo/computers/{sid}/operations` 都携带 `request_id`、`generation`、`actor`（会话、智能体与执行 ID）和 `lease_id`。控制器和 worker 在执行前先落盘日志，确保同 ID 同载荷幂等返回，同时拒绝跨越重启代际的过期指令。

## 3. 虚拟桌面容器内部是如何搭建的

桌面镜像在标准 worker 镜像之上叠加了轻量 X11 桌面与 VNC 组件：`xvfb`、`xfce4`、`x11vnc`、`novnc`、`websockify`、`xdotool`、`scrot` 和 `dbus-x11`。

入口脚本 `desktop-entrypoint.sh` 按确定顺序拉起五个进程：

```sh
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp &
# 轮询 xdotool getdisplaygeometry 等待 :99 就绪
dbus-run-session -- startxfce4 &
x11vnc -display :99 -localhost -nopw -forever -shared -rfbport 5900 &
websockify --web=/usr/share/novnc 6080 localhost:5900 &
x11vnc -display :99 -localhost -nopw -forever -shared -viewonly -rfbport 5901 &
websockify 6081 localhost:5901 &
uvicorn loop_sandbox.worker.app:app --host 0.0.0.0 --port 8000 --workers 1 &
```

这个启动拓扑里有三项关键取舍：

1. **固定 1280×800×24 帧缓冲与禁用 X11 TCP**：固定分辨率让截图、视觉坐标与浏览器窗口布局保持可预测；`-nolisten tcp` 关闭网络 X11 监听，显示服务只在容器本地 socket 可达。
2. **双 `x11vnc` + 双 `websockify` 管线**：`5900 → 6080` 提供交互控制与 noVNC 静态文件，`5901 → 6081` 启动了 `-viewonly` 参数，只允许画面输出。这样做是为了把“只读观看”的约束落在进程和协议层，而不依赖前端的 `rfb.viewOnly = true` 标志。
3. **VNC 仅监听回环地址**：两个 `x11vnc` 实例都绑定 `-localhost`，不直接暴露到容器桥接网段；外部流必须先过 `websockify`，再经控制器鉴权桥接，避免绕过租约检查。

## 4. 三段式流桥接与无密钥前端嵌入

聊天界面的虚拟桌面需要同时满足两个目标：用户可以像看直播一样流畅观看和接管桌面，但浏览器前端绝不能拿到 `loop-sandbox` 的 Bearer Token，也不能直接连接容器网络。

Loop 用一条三段式链路把虚拟桌面嵌进右侧工作区面板：

| 环节                  | 位置                                               | 职责                                                                                                |
| --------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 同源面板与 iframe     | `SandboxDesktopPanel.tsx`                          | 渲染 `/api/sandbox-desktop/{sessionId}/viewer?mode=watch\|control`，通过 `postMessage` 同步连接状态 |
| Loop HTTP / WS 代理   | `sandbox-desktop.ts`、`sandbox-desktop-upgrade.ts` | 鉴权 Loop 请求、下发受 CSP 限制的 noVNC 页面、代理静态资源、建立上游 WS 并发送首帧鉴权 JSON         |
| Controller 路由与监控 | `desktop_stream.py`                                | 校验 Origin、Token 与人类租约，按模式路由到容器 `6081` 或 `6080`，持续校验租约有效期                |

几个容易被忽略的细节决定了这条链路的安全性与稳定性：

- **首帧 JSON 鉴权，不把密钥放进 URL**：WebSocket 握手无法在浏览器里自由携带 `Authorization` 请求头，而把 Token 放在查询参数里会进入代理日志和历史记录。Loop 后端在连上控制器 `/echo/computers/{sid}/desktop-stream` 后，先发送一帧 JSON：只读模式发 `{"token":"...","mode":"watch"}`，控制模式发 `{"token":"...","lease_id":"..."}`。在此之前到达的客户端二进制 RFB 帧会在 Loop 后端暂存（上限 32 帧），待上游就绪后再按序转发。
- **服务端强制租约超时断流**：`desktop_stream.py` 为每条流并发运行三个协程——`to_worker`、`to_client` 与 `deadline`。交互模式下，收发帧前都会校验 `human` 租约，`deadline` 每秒检查容器运行状态与租约是否过期或被释放。一旦控制权交还或租约到期，服务端立即关闭 WebSocket。
- **CSP 与同源隔离**：Loop `/viewer` 路由输出的 HTML 附带严格的 `Content-Security-Policy`（`frame-ancestors 'self'`、`connect-src 'self' ws: wss:`），noVNC 的 `core/rfb.js` 等资源由 Loop 后端经控制器代理自容器 `6080`，控制器会拒绝路径穿越与非白名单后缀。面板只接收 `event.origin === window.location.origin` 且 `source === "loop-sandbox-desktop"` 的状态消息。

![Loop 对话工作区与右侧沙盒虚拟桌面面板：处于只读实时观看状态，工具栏显示绿色连接点与接管桌面按钮，画面呈现容器内 Xfce4 与有头 Chromium](./virtual-desktop-watch-zh-light.webp)

_上图：对话执行 `browser` 工具时，右侧工作区面板以同源 iframe 嵌入只读观看流（经容器 `:6081` 只读 VNC 管线转发），状态栏显示「实时观看中（只读）」。_

## 5. 租约机制与人机控制权交接

智能体和用户共享同一块 X11 屏幕，如果两者同时移动鼠标或抢夺焦点，自动化步骤和人工操作都会失控。`loop-sandbox` 通过单持有者互斥租约解决这个问题：

- **两类租约**：`agent` 租约由 Loop 后端代表当前执行持有（`holder = executionId`，默认 180 秒，剩余不足 30 秒时自动续签）；`human` 租约由用户点击“接管桌面”触发（`holder = "human-" + sessionId`，默认 600 秒）。同一台计算机同一时刻只能存在一份有效租约。
- **无缝暂停而不是直接报错**：用户点击“接管桌面”时，`SandboxDesktopHost` 会停止空闲计时器、主动释放 `agentLease`、申请 `humanLease`，随后前端将 iframe 切换到 `mode=control` 并重新连往 `6080` 交互流。此时若智能体恰好发起新的浏览器操作，`waitWhileHumanControls` 会挂起等待（同时响应 `AbortSignal` 取消），而不会把界面抢走。
- **自动回收人类控制权**：用户点击“交还控制权”、关闭或隐藏桌面面板、或离开当前组件时，前端会自动调用 `/api/sandbox-desktop/{sessionId}/release` 释放 `humanLease`，唤醒所有等待中的智能体调用，页面切回 `mode=watch` 只读流。

![人工接管虚拟桌面状态：顶部状态点变为橙色并显示已接管桌面控制，右侧按钮切换为交还控制权，流切换至可交互控制管线](./virtual-desktop-control-zh-light.webp)

_上图：点击「接管桌面」后，Loop 释放智能体租约并申请 `human` 租约，iframe 重连到 `:6080` 交互流；此时用户可直接点击和填写页面，待点击「交还控制权」后再唤醒挂起的智能体操作。_

- **底层桌面输入的快照绑定**：除了浏览器操作，Echo 还提供通用 X11 桌面原语（`screenshot`、`click`、`type`、`keypress`、`scroll`）。`worker/desktop.py` 为每次 `scrot` 截图签发唯一 `screenshot_id`，任何基于 `xdotool` 的输入都必须携带最新 ID 并在执行后立即消费；人机交接或浏览器动作也会作废当前 `screenshot_id`，强制模型重新看屏后再行动。

## 6. 复用同一套 browser 工具与 X11 指针校准

对模型而言，本地内置 WebView、本机无头 Chromium 与远端沙盒虚拟桌面暴露的是同一个 `browser` 工具，参数与审批契约完全一致。Loop 只是在 `headless-browser.ts` 中把 `mode === "sandbox"`（且未要求 `requireWebView`）的调用转发给 `SandboxDesktopHost`。

落地到虚拟桌面中的 Chromium 时，有两层配合：

1. **有头持久化上下文**：在 `worker/browser.py` 中，当 `ECHO_DESKTOP=1` 时，Playwright 以 `headless=False`、`--start-maximized` 和 `viewport=None` 启动持久化上下文，用户数据保存在 `$HOME/.echo/browser` 命名卷里。启动前会自动清理上次异常退出遗留的 `SingletonLock`/`SingletonCookie`/`SingletonSocket`，并写入偏好关闭密码管理、翻译提示和崩溃恢复气泡，避免原生弹窗遮挡页面。
2. **复用观察脚本 + 真实 X11 鼠标校准**：DOM 观察（`snapshot`、`find`、`query`）和表单操作直接复用 Loop 现有的页面脚本，通过 `evaluate` 在沙盒页面内执行，并在 Loop 侧校验 `allowed(url)` 白名单与同站导航重试。而对需要真实光标悬停或点击的 `hover` 与 `clickAt`，worker 不仅做简单的 `window.screenX + x` 换算——因为 Xfce4 标题栏、窗口边框和标签栏高度会引入偏移。`_desktop_screen_point` 会先发一次 `xdotool mousemove --sync` 到估算位置，监听页面捕获阶段真实收到的 `mousemove` 事件坐标 `(clientX, clientY)`，算出实际偏差 `(dx, dy)` 并一次校准，再执行真实的 X11 移动或点击。

```python
# worker/browser.py 校准思路示意
dx = round(target_x - float(observed["x"]))
dy = round(target_y - float(observed["y"]))
calibrated_x, calibrated_y = sx + dx, sy + dy
```

这种一次往返校准省去了硬编码窗口管理器边距的脆弱假设，同时让网页里的悬停菜单、自定义画布和防自动化检测都看到真实 X11 指针轨迹。

## 7. 空闲回收、健康探测与休眠唤醒

持久化桌面不能无限占用本机内存，也不能在容器休眠后让会话直接报错退出。两侧用分层状态机处理生命周期：

- **两级空闲计时**：每轮任务结束（`taskSettled`）后，Loop 立即释放 `agentLease` 并启动 5 分钟会话空闲计时器（人工接管期间不计时），到期只移除 Loop 侧绑定，不删除容器；`loop-sandbox` 侧则按 `idle_seconds`（Loop 创建时传 1800 秒）回收空闲实例，仅执行 `docker stop` 而不删卷，文件与浏览器 profile 完整保留。
- **合并去重的后台探活**：Loop 在返回会话快照时触发 `syncHealth`，把指向同一 `(baseUrl, sandboxId)` 的会话合并为一次 `GET /echo/computers/{sid}` 请求，默认节流间隔 3 秒、超时 2 秒。若远程服务已关闭或容器已停止，自动清理陈旧条目，避免界面显示僵尸会话。
- **透明唤醒恢复**：当代理操作、接管控制或只读拉流遇到可恢复状态（`Running desktop required`、`Desktop lease missing or expired`、`Sandbox is not running` 或 `generation` 变化）时，`recoverEntry` 会先尝试 `POST /echo/computers/{sid}/start` 拉起原容器，失败再回退 `ensureDesktopComputer`，同步新的 `sandboxId` 与 `generation`、重新绑定会话并续签租约，然后自动重试该操作。

## 8. 当前边界与限制

这套设计面向单用户本机或个人 Linux VM，以下边界属于当前架构的明确取舍：

- **非多租户隔离**：标准 Docker 容器共享宿主机内核，控制器需要挂载 Docker socket，因此不适合作为公网多租户执行平台。
- **默认离线，放开即全量出网**：容器网络默认 `internal=True`。设置 `ALLOW_EGRESS=1` 会允许整个 worker（包括 Shell 命令）访问外部网络，目前不提供域名白名单或云元数据地址过滤。
- **租约不是对抗恶意 Shell 的安全边界**：租约用于协调智能体与用户对 GUI 的正常并发操作；同一容器内执行的任意 Shell 命令仍可操作 X11 显示、读取 `/home/worker` 中的浏览器 profile 以及容器内传输 token。
- **容量与状态边界**：Echo 桌面实例上限为 4 台；容器停启保留 `/workspace` 与 `/home/worker` 卷（含浏览器登录态），但不保留运行中进程的内存和已打开的标签页；桌面镜像目前需通过 `make desktop` 本地构建，尚未纳入远端发布镜像集。

如果只看单点组件，虚拟桌面由成熟的开源积木组成；真正决定可用性的，是把它们串起来的几条边界：容器不暴露端口、Token 不进入浏览器、只读与控制在 VNC 进程层分离、以及用互斥租约让智能体与人有序共享同一块屏幕。

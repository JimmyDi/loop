import { developmentDialog, text } from "./development-dialog";
import type { DevelopmentState } from "./development-updates";
import "../src/titlebar";
import "./development-notice.css";

const banner = document.createElement("div");
banner.className = "dev-update";
const description = document.createElement("span");
description.setAttribute("role", "status");
const action = document.createElement("button");
action.type = "button";
banner.append(description, action);
const menu = developmentDialog((native) => submit(native));
const { dialog } = menu;
const settings = document.createElement("button");
settings.type = "button";
settings.className = "dev-update-settings";
let current: DevelopmentState = { phase: "disabled" };
let disposed = false;
let pending = false;
let polling = false;
let restartTimer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
let restartTimedOut = false;

const finishRestart = () => {
  if (restartTimer === undefined) return;
  clearTimeout(restartTimer);
  restartTimer = undefined;
};

// A dismissed desktop build stays available in Settings while the backend waits.
const bannerPhase = (state: DevelopmentState) =>
  state.dismissed && state.backendRevision ? "waiting" : state.phase;

const mount = () => {
  const section =
    current.phase === "ready" ? document.querySelector(".general-settings-section") : null;
  if (!section) settings.remove();
  else if (settings.parentElement !== section) section.append(settings);
  const input =
    current.phase === "disabled" || (current.dismissed && !current.backendRevision)
      ? null
      : document.querySelector(
          '.chat-workspace-body[data-empty="false"] .composer-region > .chat-composer',
        );
  if (!input || input.parentElement?.querySelector(".composer-project-selector")) {
    banner.remove();
    if (dialog.open && !section) dialog.close();
    return;
  }
  if (input.previousElementSibling !== banner) input.before(banner);
};
const observer = new MutationObserver(mount);
observer.observe(document.body, {
  childList: true,
  subtree: true,
  attributeFilter: ["data-empty"],
});

const render = (state: DevelopmentState) => {
  const { tasks = 0 } = state;
  const phase = bannerPhase(state);
  if (
    dialog.open &&
    (phase !== bannerPhase(current) ||
      current.revision !== state.revision ||
      current.backendRevision !== state.backendRevision ||
      current.tasks !== tasks)
  )
    dialog.close();
  current = state;
  banner.dataset.phase = phase;
  const messages = {
    disabled: "",
    building: text("正在后台编译…", "Building update…"),
    ready: "",
    switching: state.native ? text("正在重启…", "Restarting…") : text("正在更新…", "Updating…"),
    waiting: state.native
      ? text("等待空闲后重启", "Waiting to restart")
      : tasks
        ? text(
            tasks + " 个任务完成后自动更新",
            "Auto-update after " + tasks + (tasks === 1 ? " task" : " tasks"),
          )
        : text("保存后自动更新", "Waiting to update…"),
    failed: state.buildFailed
      ? text("编译失败", "Build failed")
      : text("更新失败", "Update failed"),
  };
  description.textContent = messages[phase];
  settings.textContent = text("重启以应用桌面更新", "Restart to apply the desktop update");
  action.title =
    phase === "ready" ? text("重启以应用桌面更新", "Restart to apply the desktop update") : "";
  action.hidden = phase !== "ready" && phase !== "failed" && (phase !== "waiting" || !tasks);
  action.textContent =
    phase === "ready"
      ? text("更新已就绪 ↻", "Update ready ↻")
      : phase === "failed"
        ? text("查看错误", "View error")
        : state.native
          ? text("立即重启", "Restart now")
          : text("立即更新", "Update now");
  mount();
};

// Polling, manual confirmation and Vite can report the same switch in any order.
export const beginRestart = (native = false) => {
  generation++;
  if (restartTimer !== undefined || restartTimedOut) return;
  restartTimer = setTimeout(() => {
    // Ignore repeated switching reports until the supervisor leaves this phase.
    restartTimedOut = true;
    render({ phase: "disabled" });
    finishRestart();
  }, 10_000);
  render({ phase: "switching", native });
};

const sync = (state: DevelopmentState) => {
  if (state.phase === "switching") return beginRestart(state.native);
  restartTimedOut = false;
  if (
    restartTimer !== undefined &&
    state.phase !== "failed" &&
    document.querySelector('.chat-workspace-body[data-connected="false"]')
  )
    return;
  if (JSON.stringify(state) !== JSON.stringify(current)) render(state);
  finishRestart();
};

const read = async (): Promise<DevelopmentState> => {
  const response = await fetch("/__desktop/state", { cache: "no-store" });
  if (!response.ok) throw new Error();
  return response.json();
};
const refresh = async () => {
  if (polling || pending) return;
  polling = true;
  const version = generation;
  try {
    const state = await read();
    if (disposed || pending || version !== generation) return;
    sync(state);
  } catch {
    /* A gateway handoff can briefly disconnect this window. */
  } finally {
    polling = false;
  }
};

action.onclick = () => menu.open({ ...current, phase: bannerPhase(current) });
settings.onclick = () => menu.open(current);
const submit = async (native: boolean) => {
  if (pending || disposed) return;
  const selected = current;
  pending = true;
  generation++;
  dialog.close();
  action.disabled = settings.disabled = true;
  try {
    const latest = await read();
    if (disposed) return;
    if (
      latest.phase !== selected.phase ||
      bannerPhase(latest) !== bannerPhase(selected) ||
      latest.backendRevision !== selected.backendRevision ||
      latest.tasks !== selected.tasks ||
      latest.revision !== selected.revision
    ) {
      sync(latest);
      return;
    }
    const revision = native ? latest.revision : (latest.backendRevision ?? latest.revision);
    const endpoint =
      (native ? "/__desktop/native?" : "/__desktop/stop?") +
      new URLSearchParams({
        ...(native && { mode: "now" }),
        revision: String(revision),
        tasks: String(latest.tasks ?? 0),
      });
    const response = await fetch(endpoint, { method: "POST" });
    if (disposed) return;
    if (response.status === 409) {
      const state = await read();
      if (!disposed) sync(state);
      return;
    }
    if (!response.ok) throw new Error();
    beginRestart(native);
  } catch {
    if (!disposed)
      description.textContent = text(
        "更新服务连接失败，请重试。",
        "Update service unavailable. Try again.",
      );
  } finally {
    pending = false;
    action.disabled = settings.disabled = false;
  }
};
void refresh();
const timer = setInterval(refresh, 1000);

if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.on("loop:backend-restart", () => beginRestart());
  import.meta.hot.dispose(() => {
    disposed = true;
    finishRestart();
    clearInterval(timer);
    observer.disconnect();
    banner.remove();
    settings.remove();
    dialog.remove();
  });
}

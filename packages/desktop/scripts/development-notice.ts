import type { DevelopmentState } from "./development-updates";
import "../src/titlebar";
import "./development-notice.css";

const text = (zh: string, en: string) =>
  (document.documentElement.lang || navigator.language).startsWith("zh") ? zh : en;
const banner = document.createElement("div");
banner.className = "dev-update";
const description = document.createElement("span");
description.setAttribute("role", "status");
const action = document.createElement("button");
action.type = "button";
banner.append(description, action);
const dialog = document.createElement("dialog");
dialog.className = "dev-update-dialog";
dialog.setAttribute("aria-labelledby", "dev-update-title");
const title = document.createElement("h2");
title.id = "dev-update-title";
const detail = document.createElement("p");
const cancel = document.createElement("button");
cancel.autofocus = true;
cancel.onclick = () => dialog.close();
const confirm = document.createElement("button");
const buttons = document.createElement("footer");
buttons.append(cancel, confirm);
dialog.append(title, detail, buttons);
document.body.append(dialog);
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

const mount = () => {
  const input =
    current.phase === "disabled"
      ? null
      : document.querySelector(
          '.chat-workspace-body[data-empty="false"] .composer-region > .chat-composer',
        );
  if (!input || input.parentElement?.querySelector(".composer-project-selector")) {
    banner.remove();
    if (dialog.open) dialog.close();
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
  const { phase, tasks = 0 } = state;
  if (
    dialog.open &&
    (phase !== current.phase || current.revision !== state.revision || current.tasks !== tasks)
  )
    dialog.close();
  current = state;
  banner.dataset.phase = phase;
  const messages = {
    disabled: "",
    building: text("正在后台编译…", "Building update…"),
    switching: text("正在更新…", "Updating…"),
    waiting: tasks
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
  action.hidden = phase !== "failed" && (phase !== "waiting" || !tasks);
  action.textContent =
    phase === "failed" ? text("查看错误", "View error") : text("立即更新", "Update now");
  mount();
};

// Polling, manual confirmation and Vite can report the same switch in any order.
export const beginRestart = () => {
  generation++;
  if (restartTimer !== undefined || restartTimedOut) return;
  restartTimer = setTimeout(() => {
    // Ignore repeated switching reports until the supervisor leaves this phase.
    restartTimedOut = true;
    render({ phase: "disabled" });
    finishRestart();
  }, 10_000);
  render({ phase: "switching" });
};

const sync = (state: DevelopmentState) => {
  if (state.phase === "switching") return beginRestart();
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

action.onclick = () => {
  const failed = current.phase === "failed";
  title.textContent = failed
    ? text("更新失败", "Update failed")
    : text("立即更新 Loop？", "Update Loop now?");
  detail.textContent = failed
    ? (current.message ?? "")
    : text(
        "立即更新会停止所有会话中正在运行的 " +
          current.tasks +
          " 个任务并重启服务。已保存的会话记录将保留。",
        "Updating stops running tasks across all chats (" +
          current.tasks +
          ") and restarts the service. Saved history is preserved.",
      );
  cancel.textContent = failed ? text("关闭", "Close") : text("等待任务完成", "Wait for tasks");
  confirm.hidden = failed;
  confirm.textContent = text("停止任务并更新", "Stop tasks and update");
  dialog.showModal();
  cancel.focus();
};
confirm.onclick = async () => {
  if (pending || current.phase !== "waiting" || !current.tasks) return;
  pending = true;
  dialog.close();
  action.disabled = true;
  try {
    const latest = await read();
    if (disposed) return;
    if (
      latest.phase !== "waiting" ||
      latest.tasks !== current.tasks ||
      latest.revision !== current.revision
    ) {
      sync(latest);
      return;
    }
    const response = await fetch("/__desktop/stop", { method: "POST" });
    if (!response.ok) throw new Error();
    if (!disposed) beginRestart();
  } catch {
    if (!disposed)
      description.textContent = text(
        "更新服务连接失败，请重试。",
        "Update service unavailable. Try again.",
      );
  } finally {
    pending = false;
    action.disabled = false;
  }
};
void refresh();
const timer = setInterval(refresh, 1000);

if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.on("loop:backend-restart", beginRestart);
  import.meta.hot.dispose(() => {
    disposed = true;
    finishRestart();
    clearInterval(timer);
    observer.disconnect();
    banner.remove();
    dialog.remove();
  });
}

import type { DevelopmentState } from "./development-updates";

export const text = (zh: string, en: string) =>
  (document.documentElement.lang || navigator.language).startsWith("zh") ? zh : en;

export const developmentDialog = (submit: (native: boolean) => Promise<void>) => {
  const dialog = document.createElement("dialog");
  dialog.className = "dev-update-dialog";
  dialog.setAttribute("aria-labelledby", "dev-update-title");
  dialog.setAttribute("aria-describedby", "dev-update-detail");
  const title = document.createElement("h2");
  title.id = "dev-update-title";
  title.tabIndex = -1;
  title.autofocus = true;
  const detail = document.createElement("p");
  detail.id = "dev-update-detail";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.onclick = () => dialog.close();
  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = "dev-update-confirm";
  const buttons = document.createElement("footer");
  buttons.append(cancel, confirm);
  dialog.append(title, detail, buttons);
  document.body.append(dialog);

  const open = (state: DevelopmentState) => {
    const ready = state.phase === "ready";
    const failed = state.phase === "failed";
    const tasks = state.tasks ?? 0;
    const native = ready || state.native === true;
    if (dialog.open || (!ready && !failed && !(state.phase === "waiting" && tasks))) return;

    dialog.dataset.mode = !failed && tasks ? "stop-tasks" : "default";
    cancel.textContent = failed ? text("关闭", "Close") : text("取消", "Cancel");
    confirm.hidden = failed;
    if (failed) {
      title.textContent = text("更新失败", "Update failed");
      detail.textContent = state.message ?? "";
    } else if (tasks) {
      title.textContent = native
        ? text("停止任务并重启 Loop？", "Stop tasks and restart Loop?")
        : text("停止任务并更新 Loop？", "Stop tasks and update Loop?");
      detail.textContent = text(
        "将停止所有会话中的 " +
          tasks +
          " 个运行中任务。已保存的会话记录会保留。" +
          (native ? "重启会关闭终端和浏览器标签页。" : ""),
        (tasks === 1 ? "This stops 1 running task." : "This stops " + tasks + " running tasks.") +
          " Saved chat history is kept." +
          (native ? " Restarting closes terminals and browser tabs." : ""),
      );
      confirm.textContent = native
        ? text("停止任务并重启", "Stop tasks and restart")
        : text("停止任务并更新", "Stop tasks and update");
    } else {
      title.textContent = text("重启 Loop 以应用更新？", "Restart Loop to apply the update?");
      detail.textContent = text(
        "重启会关闭终端和浏览器标签页。也可以继续工作，更新将在下次启动时生效。",
        "Restarting closes terminals and browser tabs. You can keep working and apply the update on your next launch.",
      );
      confirm.textContent = text("重启", "Restart");
    }
    confirm.onclick = failed ? null : () => submit(native);
    dialog.showModal();
    title.focus();
  };
  return { dialog, open };
};

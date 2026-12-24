import "./client.css";
import "./titlebar";

const chinese = navigator.language.startsWith("zh");
const label = (zh: string, en: string) => (chinese ? zh : en);
const button = document.createElement("button");
button.type = "button";
button.className = "desktop-update action-button icon ghost";
button.hidden = true;
button.innerHTML =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/></svg>' +
  '<svg class="update-ring" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">' +
  '<circle cx="12" cy="12" r="10" opacity="0.2"/>' +
  '<circle cx="12" cy="12" r="10" pathLength="100" stroke-dasharray="100" transform="rotate(-90 12 12)"/></svg>';
const messages: Record<string, string> = {
  available: label("下载并安装更新，空闲时重启", "Download and install update, restart when idle"),
  downloading: label("正在下载更新", "Downloading update"),
  waiting: label("停止任务并更新", "Stop tasks and update"),
  stopping: label("正在停止任务", "Stopping tasks"),
  installing: label("正在更新，即将重启", "Installing update and restarting"),
  error: label("更新失败", "Update failed"),
};
let phase = "";
let version = "";
let pending = false;
let disposed = false;
const setPhase = (next: string, progress?: number) => {
  phase = next;
  button.setAttribute("data-phase", phase);
  if (phase === "downloading" && typeof progress === "number" && Number.isFinite(progress)) {
    button.setAttribute("data-indeterminate", "false");
    button.style.setProperty("--update-offset", String(100 - Math.min(100, Math.max(0, progress))));
  } else {
    button.setAttribute("data-indeterminate", String(phase === "downloading"));
    button.style.removeProperty("--update-offset");
  }
};
const setDescription = (description: string) => {
  button.title = description;
  button.setAttribute("aria-label", description);
};
const mount = () => {
  const navigation = document.querySelector(".navigation-bar");
  if (navigation && button.parentElement !== navigation) navigation.append(button);
};
const observer = new MutationObserver(mount);
observer.observe(document.body, { childList: true, subtree: true });
mount();
const requestUpdate = async (stop: boolean) => {
  const next = stop ? "stopping" : "downloading";
  const path = stop
    ? "/__desktop/stop"
    : "/__desktop/update?version=" + encodeURIComponent(version);
  pending = true;
  button.setAttribute("aria-disabled", "true");
  setPhase(next);
  setDescription(messages[next]);
  try {
    const response = await fetch(path, { method: "POST" });
    if (!response.ok) throw new Error();
  } catch {
    setPhase("error");
    setDescription(label("更新服务连接失败", "Update service unavailable"));
  } finally {
    pending = false;
    button.setAttribute("aria-disabled", String(phase === next));
  }
};
button.onclick = () => {
  if (pending) return;
  if (phase === "available" && version) {
    void requestUpdate(false);
    return;
  }
  if (phase === "error") {
    window.alert(button.title);
    return;
  }
  if (
    phase === "waiting" &&
    window.confirm(
      label(
        "更新已就绪。停止正在运行的任务并更新重启？",
        "Update ready. Stop running tasks, install the update and restart?",
      ),
    )
  ) {
    void requestUpdate(true);
  }
};
const refresh = async () => {
  if (pending) return;
  try {
    const response = await fetch("/__desktop/state");
    if (!response.ok) throw new Error();
    const value = await response.json();
    if (disposed || pending) return;
    setPhase(value.phase, value.progress);
    version = value.version ?? "";
    button.hidden =
      !messages[phase] ||
      (phase === "error" && button.hidden && !(typeof value.version === "string" && value.version));
    button.setAttribute(
      "aria-disabled",
      String(phase !== "available" && phase !== "waiting" && phase !== "error"),
    );
    setDescription(
      [
        messages[phase] ?? "",
        value.version,
        typeof value.progress !== "number" ? "" : Math.round(value.progress) + "%",
        value.message,
      ]
        .filter(Boolean)
        .join(" · "),
    );
  } catch {
    if (disposed || pending) return;
    setPhase("error");
    button.setAttribute("aria-disabled", "false");
    setDescription(label("更新服务连接失败", "Update service unavailable"));
  }
};
void refresh();
const refreshTimer = setInterval(() => {
  void refresh();
}, 2000);
if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.dispose(() => {
    disposed = true;
    clearInterval(refreshTimer);
    observer.disconnect();
    button.remove();
  });
}

import { expect, test, vi } from "vitest";

import type { DevelopmentState } from "./development-updates";

vi.mock("../src/titlebar", () => ({}));

test("an update follows the composer and only explicit confirmation stops tasks", async () => {
  vi.useFakeTimers();
  const element = () => ({
    textContent: "",
    hidden: false,
    open: false,
    dataset: {} as Record<string, string>,
    disabled: false,
    append: vi.fn(),
    remove: vi.fn(),
    setAttribute: vi.fn(),
    focus: vi.fn(),
    onclick: async () => {},
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
  });
  const nodes: ReturnType<typeof element>[] = [];
  let empty = true;
  let connected = true;
  let selectorVisible = false;
  let showSettings = false;
  const section = element();
  const composer = () => ({
    before: vi.fn(),
    parentElement: {
      querySelector: (name: string) => selectorVisible && name === ".composer-project-selector",
    },
  });
  let input = composer();
  let mount = () => {};
  vi.stubGlobal("document", {
    documentElement: { lang: "zh" },
    body: element(),
    querySelector: (selector: string) => {
      if (selector === ".general-settings-section") return showSettings ? section : null;
      if (selector.includes("data-connected")) return connected ? null : input;
      return empty && selector.includes('data-empty="false"') ? null : input;
    },
    createElement: () => {
      const node = element();
      nodes.push(node);
      return node;
    },
  });
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(callback: () => void) {
        mount = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  let state: DevelopmentState = { phase: "building" };
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    json: async () => state,
  }));
  vi.stubGlobal("fetch", fetch);
  try {
    const { beginRestart } = await import("./development-notice");
    await vi.advanceTimersByTimeAsync(0);
    const [banner, message, action, dialog, title, detail, cancel, confirm, footer, settings] =
      nodes;
    expect(message!.textContent).toContain("后台编译");
    expect(action!.hidden).toBe(true);
    expect(input.before).not.toHaveBeenCalled();
    empty = false;
    selectorVisible = true;
    mount();
    expect(input.before).not.toHaveBeenCalled();
    selectorVisible = false;
    input = composer();
    mount();
    expect(input.before).toHaveBeenCalledWith(banner);
    state = { phase: "waiting", tasks: 2, revision: 1 };
    await vi.advanceTimersByTimeAsync(1000);
    expect(message!.textContent).toContain("2 个任务");
    await action!.onclick();
    expect(dialog!.open).toBe(true);
    empty = true;
    banner!.remove.mockClear();
    mount();
    expect(banner!.remove).toHaveBeenCalledOnce();
    expect(dialog!.open).toBe(false);
    empty = false;
    input = composer();
    mount();
    expect(input.before).toHaveBeenCalledWith(banner);
    await action!.onclick();
    await cancel!.onclick();
    expect(dialog!.open).toBe(false);
    await action!.onclick();
    state = { phase: "waiting", tasks: 3, revision: 2 };
    await confirm!.onclick();
    expect(fetch.mock.calls.every(([url]) => url === "/__desktop/state")).toBe(true);
    await action!.onclick();
    await confirm!.onclick();
    expect(fetch).toHaveBeenLastCalledWith("/__desktop/stop?revision=2&tasks=3", {
      method: "POST",
    });
    expect(banner!.dataset.phase).toBe("switching");
    state = { phase: "failed", message: "<example>" };
    await vi.advanceTimersByTimeAsync(1000);
    await action!.onclick();
    expect(detail!.textContent).toBe("<example>");
    expect(confirm!.hidden).toBe(true);
    state = { phase: "disabled" };
    await vi.advanceTimersByTimeAsync(1000);
    expect(banner!.remove).toHaveBeenCalled();
    expect(banner!.dataset.phase).toBe("disabled");

    // Polling alone must suppress Retry even if the Vite notification was missed.
    connected = false;
    state = { phase: "switching" };
    await vi.advanceTimersByTimeAsync(3000);
    expect(banner!.dataset.phase).toBe("switching");
    expect(message!.textContent).toContain("正在更新");
    state = { phase: "disabled" };
    await vi.advanceTimersByTimeAsync(1000);
    expect(banner!.dataset.phase).toBe("switching");
    connected = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(banner!.dataset.phase).toBe("disabled");

    // A second signal cannot extend the deadline or revive an expired notice.
    connected = false;
    state = { phase: "switching" };
    beginRestart();
    await vi.advanceTimersByTimeAsync(5000);
    beginRestart();
    await vi.advanceTimersByTimeAsync(4999);
    expect(banner!.dataset.phase).toBe("switching");
    banner!.remove.mockClear();
    await vi.advanceTimersByTimeAsync(1);
    expect(banner!.dataset.phase).toBe("disabled");
    expect(banner!.remove).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3000);
    expect(message!.textContent).toBe("");
    state = { phase: "disabled" };
    await vi.advanceTimersByTimeAsync(1000);
    beginRestart();
    expect(banner!.dataset.phase).toBe("switching");
    state = { phase: "failed", message: "Worker exited" };
    await vi.advanceTimersByTimeAsync(1000);
    expect(banner!.dataset.phase).toBe("failed");
    expect(message!.textContent).toBe("更新失败");
    expect(footer!.append).toHaveBeenCalledExactlyOnceWith(cancel, confirm);
    connected = true;
    state = { phase: "ready", tasks: 2, revision: 4 };
    await vi.advanceTimersByTimeAsync(1000);
    expect(action!.textContent).toContain("更新已就绪");
    title!.focus.mockClear();
    const count = fetch.mock.calls.length;
    await action!.onclick();
    expect(dialog!.dataset.mode).toBe("stop-tasks");
    expect(title!.focus).toHaveBeenCalledOnce();
    expect(cancel!.focus).not.toHaveBeenCalled();
    expect(confirm!.focus).not.toHaveBeenCalled();
    expect(confirm!.textContent).toBe("停止任务并重启");
    expect(detail!.textContent).toContain("2 个运行中任务");
    await cancel!.onclick();
    expect(dialog!.open).toBe(false);
    expect(fetch.mock.calls).toHaveLength(count);
    await action!.onclick();
    await confirm!.onclick();
    expect(fetch).toHaveBeenLastCalledWith("/__desktop/native?mode=now&revision=4&tasks=2", {
      method: "POST",
    });
    state = { ...state, dismissed: true, backendRevision: 7 };
    await vi.advanceTimersByTimeAsync(1000);
    expect(message!.textContent).toContain("2 个任务完成后自动更新");
    await action!.onclick();
    expect(confirm!.textContent).toBe("停止任务并更新");
    await cancel!.onclick();
    empty = true;
    showSettings = true;
    mount();
    expect(section.append).toHaveBeenCalledWith(settings);
    await settings!.onclick();
    expect(dialog!.open).toBe(true);
    expect(confirm!.textContent).toBe("停止任务并重启");
    await cancel!.onclick();
    state = { phase: "ready", revision: 5, tasks: 0 };
    await vi.advanceTimersByTimeAsync(1000);
    await settings!.onclick();
    expect(dialog!.dataset.mode).toBe("default");
    expect(confirm!.textContent).toBe("重启");
    await confirm!.onclick();
    expect(fetch).toHaveBeenLastCalledWith("/__desktop/native?mode=now&revision=5&tasks=0", {
      method: "POST",
    });
    expect(message!.textContent).toContain("正在重启");
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

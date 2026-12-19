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
    const [banner, message, action, dialog, , detail, cancel, confirm] = nodes;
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
    expect(fetch).toHaveBeenLastCalledWith("/__desktop/stop", { method: "POST" });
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
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

import type { BrowserControlCommand } from "@loop/web-ui";
import type { Page } from "playwright-core";

const heartbeatMs = 15_000;

type Point = { x: number; y: number };
type Pointer = { page: Page; held?: Point };

const cancelPointer = async (pointer: Pointer) => {
  if (!pointer.held) return;
  try {
    await pointer.page.mouse.move(-1, -1);
  } finally {
    await pointer.page.mouse.up();
    pointer.held = undefined;
  }
};

const dispatchPointer = async (
  pointer: Pointer,
  { phase, x, y }: Extract<BrowserControlCommand, { action: "pointer" }>,
) => {
  const { mouse } = pointer.page;
  if (phase === "down") {
    if (pointer.held) await cancelPointer(pointer);
    await mouse.move(x, y);
    pointer.held = { x, y };
    await mouse.down();
    return;
  }
  if (!pointer.held) return;
  try {
    if (pointer.held.x !== x || pointer.held.y !== y) {
      await mouse.move(x, y);
      pointer.held = { x, y };
    }
  } finally {
    if (phase === "up") {
      await mouse.up();
      pointer.held = undefined;
    }
  }
};

export const createHeadlessControl = (changed: (id: string, active: boolean) => void) => {
  const leases = new Map<
    string,
    Pointer & {
      token: string;
      tabId?: string;
      expires: ReturnType<typeof setTimeout>;
      released: Promise<void>;
      pending: Promise<void>;
      closing?: Promise<void>;
      release(): void;
    }
  >();
  const release = (id: string) => {
    const lease = leases.get(id);
    if (!lease) return;
    lease.closing ??= lease.pending
      .then(() => cancelPointer(lease))
      .catch(() => {})
      .then(() => {
        clearTimeout(lease.expires);
        leases.delete(id);
        lease.release();
        changed(id, false);
      });
    return lease.closing;
  };
  const heartbeat = (id: string) => setTimeout(() => void release(id), heartbeatMs).unref();
  return {
    active: (id: string) => leases.has(id),
    release,
    async wait(id: string, signal: AbortSignal) {
      while (leases.has(id)) {
        signal.throwIfAborted();
        const lease = leases.get(id)!;
        await new Promise<void>((resolve, reject) => {
          const abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
          void lease.released.then(() => {
            signal.removeEventListener("abort", abort);
            resolve();
          });
        });
      }
    },
    async handle(
      id: string,
      getPage: (tabId?: string) => Page | undefined,
      command: BrowserControlCommand,
    ) {
      if (command.action === "end") {
        const lease = leases.get(id);
        if (lease?.token === command.token) await release(id);
        return {};
      }
      if (command.action === "begin") {
        const page = getPage(command.tabId);
        if (!page) throw new Error("Open a Chromium tab before taking control");
        if (leases.has(id)) throw new Error("The browser already has an active manual controller");
        const token = crypto.randomUUID();
        const { promise, resolve } = Promise.withResolvers<void>();
        leases.set(id, {
          token,
          page,
          tabId: command.tabId,
          expires: heartbeat(id),
          released: promise,
          pending: Promise.resolve(),
          release: resolve,
        });
        changed(id, true);
        try {
          await page.evaluate(
            "delete document.__loopBrowserSnapshot; delete document.__loopBrowserBaseline",
          );
        } catch (error) {
          await release(id);
          throw error;
        }
        return { token };
      }
      const lease = leases.get(id);
      if (!lease || lease.token !== command.token || lease.closing)
        throw new Error("Manual browser control expired");
      const page = getPage(lease.tabId);
      if (!page || page !== lease.page)
        throw new Error("The controlled browser tab is unavailable");
      clearTimeout(lease.expires);
      lease.expires = heartbeat(id);
      if (command.action === "heartbeat") return {};
      if (command.action === "preview") {
        const size = page.viewportSize();
        if (!size) throw new Error("Browser viewport is unavailable");
        const preview = await page.screenshot({ type: "jpeg", quality: 65, timeout: 3_000 });
        return { ...size, image: preview.toString("base64") };
      }
      const input = lease.pending.then(async () => {
        if (leases.get(id) !== lease) throw new Error("Manual browser control expired");
        if (command.action === "click" || command.action === "pointer") {
          const size = page.viewportSize();
          if (
            !size ||
            command.x < 0 ||
            command.y < 0 ||
            command.x >= size.width ||
            command.y >= size.height
          )
            throw new Error("Point is outside the browser viewport");
          if (command.action === "click") await page.mouse.click(command.x, command.y);
          else await dispatchPointer(lease, command);
        } else if (command.action === "pointerCancel") {
          await cancelPointer(lease);
        } else if (command.action === "scroll") {
          await page.mouse.wheel(0, command.delta);
        } else if (command.action === "text") {
          await page.keyboard.insertText(command.text);
        } else if (command.action === "key") {
          await page.keyboard.press(command.key);
        }
      });
      lease.pending = input.catch(() => {});
      await input;
      return {};
    },
  };
};

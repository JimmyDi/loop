import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";

import { registerDesktopTerminal, terminalTab } from "./desktop-terminal";

export type TerminalStatus =
  | { phase: "starting" | "running" | "failed" }
  | { phase: "ended"; code: number | null };

const sessions = new Map<string, ReturnType<typeof createTerminalSession>>();

const createTerminalSession = (id: string, sessionId: string) => {
  const element = document.createElement("div");
  element.className = "project-terminal-surface";
  const term = new Terminal({
    cursorBlink: true,
    fontSize: 13,
    fontFamily: 'ui-monospace, "SFMono-Regular", Consolas, monospace',
    scrollback: 3_000,
    disableStdin: true,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  let status: TerminalStatus = { phase: "starting" };
  let listener: ((value: TerminalStatus) => void) | undefined;
  let disposed = false;
  let started = false;
  let displayed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<unknown> = Promise.resolve();
  const publish = (value: TerminalStatus) => {
    status = value;
    listener?.(value);
  };
  const close = () => void terminalTab(id, { action: "close" }).catch(() => {});
  const fail = () => {
    if (disposed || status.phase !== "running") return;
    term.options.disableStdin = true;
    publish({ phase: "failed" });
    close();
  };
  const poll = async () => {
    if (disposed || status.phase !== "running") return;
    try {
      const data = await terminalTab(id, { action: "read" });
      if (disposed || status.phase !== "running") return;
      if (!data) throw new Error("Missing terminal output");
      if (data.bytes.length)
        await new Promise<void>((done) => term.write(Uint8Array.from(data.bytes), done));
      if (disposed || status.phase !== "running") return;
      if (data.ended) {
        term.options.disableStdin = true;
        publish({ phase: "ended", code: data.exitCode });
        close();
        return;
      }
      timer = setTimeout(() => void poll(), displayed ? (data.bytes.length ? 0 : 35) : 150);
    } catch {
      fail();
    }
  };
  const queue = (action: () => Promise<unknown>) => {
    pending = pending.then(action).catch(fail);
  };
  const running = () => !disposed && status.phase === "running";
  const resize = (cols: number, rows: number) => {
    if (running()) return terminalTab(id, { action: "resize", cols, rows });
    return Promise.resolve();
  };
  let queuedInput = 0;
  term.onData((value) => {
    const bytes = new TextEncoder().encode(value);
    if (status.phase !== "running" || queuedInput + bytes.length > 256 * 1024) return;
    queuedInput += bytes.length;
    queue(async () => {
      try {
        for (let offset = 0; offset < bytes.length && running(); offset += 16 * 1024)
          await terminalTab(id, {
            action: "write",
            bytes: Array.from(bytes.subarray(offset, offset + 16 * 1024)),
          });
      } finally {
        queuedInput -= bytes.length;
      }
    });
  });
  term.onResize(({ cols, rows }) => queue(() => resize(cols, rows)));
  const measure = () => {
    if (element.clientWidth && element.clientHeight) fit.fit();
  };
  const start = async () => {
    started = true;
    try {
      await terminalTab(id, { action: "open", sessionId, cols: term.cols, rows: term.rows });
      if (disposed) {
        close();
        return;
      }
      term.options.disableStdin = false;
      publish({ phase: "running" });
      queue(() => resize(term.cols, term.rows));
      void poll();
    } catch {
      if (!disposed) publish({ phase: "failed" });
    }
  };
  return {
    attach(host: HTMLDivElement, receive: (value: TerminalStatus) => void) {
      host.append(element);
      if (!term.element) term.open(element);
      displayed = true;
      listener = receive;
      receive(status);
      const colors = getComputedStyle(host);
      term.options.theme = {
        background: colors.backgroundColor,
        foreground: colors.color,
        cursor: colors.color,
      };
      measure();
      const observer =
        typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
      observer?.observe(element);
      term.focus();
      if (!started) void start();
      return () => {
        observer?.disconnect();
        displayed = false;
        listener = undefined;
        // The emulator owns this subtree and keeps its scrollback between mounts.
        element.remove();
      };
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      close();
      term.dispose();
      element.remove();
    },
  };
};

export const desktopTerminalSession = (id: string, sessionId: string) => {
  const existing = sessions.get(id);
  if (existing) return existing;
  const session = createTerminalSession(id, sessionId);
  sessions.set(id, session);
  registerDesktopTerminal(id, () => {
    sessions.delete(id);
    session.dispose();
  });
  return session;
};

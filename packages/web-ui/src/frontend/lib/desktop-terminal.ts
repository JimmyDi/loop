type TerminalSize = { cols: number; rows: number };
export type TerminalRequest =
  | ({ action: "open"; sessionId: string } & TerminalSize)
  | ({ action: "resize" } & TerminalSize)
  | { action: "write"; bytes: number[] }
  | { action: "read" | "close" };

export type TerminalOutput = { bytes: number[]; ended: boolean; exitCode: number | null };

const bridge = () => {
  const desktop = globalThis.window as
    | (Window & {
        __LOOP_DESKTOP_TERMINAL__?: boolean;
        __TAURI_INTERNALS__?: {
          invoke(command: string, args: object): Promise<TerminalOutput | null>;
        };
      })
    | undefined;
  return desktop?.__LOOP_DESKTOP_TERMINAL__ ? desktop.__TAURI_INTERNALS__ : undefined;
};

export const hasDesktopTerminal = () => Boolean(bridge());

export const terminalTab = (id: string, request: TerminalRequest) => {
  const native = bridge();
  return native
    ? native.invoke("terminal_tab", { id, request })
    : Promise.reject(new Error("Desktop terminal unavailable"));
};

const disposers = new Map<string, () => void>();

export const registerDesktopTerminal = (id: string, dispose: () => void) => {
  disposers.set(id, dispose);
};

export const disposeDesktopTerminal = (id: string) => {
  const dispose = disposers.get(id);
  disposers.delete(id);
  dispose?.();
};

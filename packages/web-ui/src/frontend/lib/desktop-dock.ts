type DesktopWindow = Window & {
  __LOOP_MACOS_TITLEBAR__?: boolean;
  __TAURI_INTERNALS__?: {
    invoke(command: string, args: { value: number | null }): Promise<unknown>;
  };
};

export const desktopDock = () => {
  const desktop = globalThis.window as DesktopWindow | undefined;
  return desktop?.__LOOP_MACOS_TITLEBAR__ ? desktop.__TAURI_INTERNALS__ : undefined;
};

type DesktopWindow = Window & {
  __LOOP_DIAGNOSTIC_EXPORT__?: boolean;
  __TAURI_INTERNALS__?: {
    invoke: (
      command: string,
      args: { preview: { format: string; text: string } },
    ) => Promise<unknown>;
  };
};

export const diagnosticExportLimit = 1024 * 1024;

export const saveDiagnostics = async (format: string, text: string) => {
  try {
    if (
      (format !== "json" && format !== "txt") ||
      !text.trim() ||
      new TextEncoder().encode(text).length > diagnosticExportLimit
    )
      return "saveFailed";
    const desktop = window as DesktopWindow;
    if (desktop.__LOOP_DIAGNOSTIC_EXPORT__ === true) {
      const result = await desktop.__TAURI_INTERNALS__?.invoke("save_diagnostics", {
        preview: { format, text },
      });
      return result === "saved" || result === "cancelled" ? result : "saveFailed";
    }
    const link = document.createElement("a");
    link.download = "loop-diagnostics." + format;
    const url = URL.createObjectURL(
      new Blob([text], { type: format === "json" ? "application/json" : "text/plain" }),
    );
    try {
      link.href = url;
      link.click();
      return "downloadStarted";
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch {
    return "saveFailed";
  }
};

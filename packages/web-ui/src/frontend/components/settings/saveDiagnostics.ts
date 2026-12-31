type DesktopWindow = Window & {
  __LOOP_DIAGNOSTIC_EXPORT__?: boolean;
  __TAURI_INTERNALS__?: {
    invoke: (
      command: string,
      args: { preview: { format: "jsonl"; text: string } },
    ) => Promise<unknown>;
  };
};

const diagnosticExportLimit = 1024 * 1024;

export const saveDiagnostics = async (text: string) => {
  try {
    if (!text.trim() || !text.endsWith("\n")) return "saveFailed";
    if (new TextEncoder().encode(text).length > diagnosticExportLimit) return "tooLarge";
    const desktop = window as DesktopWindow;
    if (desktop.__LOOP_DIAGNOSTIC_EXPORT__ === true) {
      const result = await desktop.__TAURI_INTERNALS__?.invoke("save_diagnostics", {
        preview: { format: "jsonl", text },
      });
      return result === "saved" ? "saved" : "saveFailed";
    }
    const link = document.createElement("a");
    link.download = "loop-diagnostics.jsonl";
    const url = URL.createObjectURL(new Blob([text], { type: "application/x-ndjson" }));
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

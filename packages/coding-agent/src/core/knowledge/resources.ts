import { getAgentDir } from "../../config";
import { components, installedDirectory } from "./catalog";
import { installed } from "./inference";
import { installModels, type InstallProgress } from "./installation";

export class KnowledgeResources {
  private stop?: AbortController;
  private phase: "idle" | "installing" | "error" | "paused" = "idle";
  private progress?: InstallProgress;
  private error?: string;

  constructor(private readonly agentDir = getAgentDir()) {}

  status() {
    const progress = this.progress;
    return {
      phase: this.phase,
      installed: !!installed(installedDirectory(this.agentDir)),
      progress: progress && {
        current: progress.current,
        received: progress.received,
        total: progress.total,
      },
      error: this.error,
      components: components.map(({ role, name, files }) => ({
        role,
        name,
        bytes: files.reduce((sum, file) => sum + file.bytes, 0),
        received: files.reduce((sum, file) => sum + (progress?.files[file.path] ?? 0), 0),
        active: files.some((file) => file.path === progress?.current),
      })),
    };
  }

  pause() {
    this.stop?.abort();
  }

  async install(localAssets?: string) {
    if (this.stop) throw new Error("knowledge_install_busy");
    const stop = new AbortController();
    this.stop = stop;
    this.phase = "installing";
    this.progress = undefined;
    this.error = undefined;
    const idle = new AbortController();
    const timeout = setTimeout(() => idle.abort(), 3_600_000).unref();
    try {
      await installModels(
        this.agentDir,
        AbortSignal.any([stop.signal, idle.signal]),
        (data) => {
          timeout.refresh();
          this.progress = data;
        },
        localAssets,
      );
      this.phase = "idle";
      this.progress = undefined;
    } catch (error) {
      this.phase = stop.signal.aborted ? "paused" : "error";
      const message = error instanceof Error ? error.message : "";
      this.error = stop.signal.aborted
        ? undefined
        : ["assets_unavailable", "disk_space", "invalid_manifest", "invalid_resource"].includes(
              message,
            )
          ? message
          : "install_failed";
      throw error;
    } finally {
      clearTimeout(timeout);
      this.stop = undefined;
    }
  }
}

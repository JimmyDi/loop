import { getAgentDir } from "../../config";
import { closeKnowledgeModel } from "../model-runtime";
import { resourceErrorCode } from "../resources/download-error";
import { withResourceTimeout } from "../resources/download-timeout";
import { components, installedDirectory } from "./catalog";
import { pauseLibraryEmbeddings } from "./embedding-jobs";
import { installed } from "./inference";
import { installModels, type InstallProgress } from "./installation";
import { removeModels, removingModels } from "./model-storage";
import { libraryFile } from "./store";

const installError = (error: unknown) => {
  const code = resourceErrorCode(error);
  if (
    code === "resource_integrity_failed" ||
    code === "download_size_invalid" ||
    code === "download_range_invalid"
  )
    return "invalid_resource";
  return code ?? "install_failed";
};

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

  async uninstall() {
    if (this.stop) throw new Error("knowledge_install_busy");
    await removeModels(this.agentDir, () => {
      pauseLibraryEmbeddings(libraryFile(this.agentDir));
      closeKnowledgeModel(installedDirectory(this.agentDir));
    });
    this.phase = "idle";
    this.progress = undefined;
    this.error = undefined;
  }

  async install(localAssets?: string) {
    if (this.stop || removingModels(installedDirectory(this.agentDir)))
      throw new Error("knowledge_install_busy");
    const stop = new AbortController();
    this.stop = stop;
    this.phase = "installing";
    this.progress = undefined;
    this.error = undefined;
    try {
      await withResourceTimeout(stop.signal, (signal, refresh) =>
        installModels(
          this.agentDir,
          signal,
          (data) => {
            refresh();
            this.progress = data;
          },
          localAssets,
        ),
      );
      this.phase = "idle";
      this.progress = undefined;
    } catch (error) {
      this.phase = stop.signal.aborted ? "paused" : "error";
      this.error = stop.signal.aborted ? undefined : installError(error);
      throw error;
    } finally {
      this.stop = undefined;
    }
  }
}

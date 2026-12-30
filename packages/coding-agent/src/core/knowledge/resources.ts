import { getAgentDir } from "../../config";
import { closeKnowledgeModel, recognizePage } from "../model-runtime";
import { resourceErrorCode } from "../resources/download-error";
import { withResourceTimeout } from "../resources/download-timeout";
import type { OcrPage } from "./ocr";
import {
  components,
  ocrComponents,
  installedDirectory,
  type ModelGroup,
  type Asset,
} from "./catalog";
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

class ResourceGroup<Role extends string> {
  private stop?: AbortController;
  private phase: "idle" | "installing" | "error" | "paused" = "idle";
  private progress?: InstallProgress;
  private error?: string;

  constructor(
    protected readonly agentDir: string,
    private readonly group: ModelGroup,
    private readonly entries: readonly { role: Role; name: string; files: readonly Asset[] }[],
  ) {}

  status() {
    const progress = this.progress;
    return {
      phase: this.phase,
      installed: !!installed(installedDirectory(this.agentDir, this.group), this.group),
      progress: progress && {
        current: progress.current,
        received: progress.received,
        total: progress.total,
      },
      error: this.error,
      components: this.entries.map(({ role, name, files }) => ({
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
    await removeModels(
      this.agentDir,
      () => {
        if (this.group === "search") {
          pauseLibraryEmbeddings(libraryFile(this.agentDir));
          closeKnowledgeModel(installedDirectory(this.agentDir));
        }
        closeKnowledgeModel(installedDirectory(this.agentDir, "ocr"));
      },
      this.group,
    );
    this.phase = "idle";
    this.progress = undefined;
    this.error = undefined;
  }

  async install(localAssets?: string) {
    if (this.stop || removingModels(installedDirectory(this.agentDir, this.group)))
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
          this.group,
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

export class KnowledgeResources extends ResourceGroup<(typeof components)[number]["role"]> {
  constructor(agentDir = getAgentDir()) {
    super(agentDir, "search", components);
  }
}

export class KnowledgeOcr extends ResourceGroup<(typeof ocrComponents)[number]["role"]> {
  constructor(agentDir = getAgentDir()) {
    super(agentDir, "ocr", ocrComponents);
  }
  recognize(page: OcrPage, signal = new AbortController().signal) {
    return recognizePage(this.agentDir, page, signal);
  }
}

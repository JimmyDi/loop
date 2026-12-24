import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { matchesResource } from "../resources/file-integrity";
import { executable, filesFor, type Installation, type ModelGroup } from "./catalog";

export class Inference {
  private child?: ChildProcessWithoutNullStreams;
  private disposed = false;
  private timer?: NodeJS.Timeout;
  private tail = Promise.resolve();
  private pending?: { resolve: (data: unknown) => void; reject: (error: Error) => void };

  // Allow interactive requests between background indexing batches.
  private indexing = Promise.resolve();
  index<T>(run: () => Promise<T>) {
    const work = this.indexing.then(run);
    this.indexing = work.then(
      () => {},
      () => {},
    );
    return work;
  }

  constructor(
    private readonly directory: string,
    private readonly assets: Installation,
    private readonly group: ModelGroup = "search",
  ) {}

  close(dispose = false) {
    if (dispose) this.disposed = true;
    clearTimeout(this.timer);
    const child = this.child;
    this.child = undefined;
    child?.kill();
    this.pending?.reject(new Error("knowledge_inference_failed"));
    this.pending = undefined;
  }

  private async start(signal: AbortSignal) {
    if (this.disposed) throw new Error("knowledge_models_required");
    if (this.child) return this.child;
    for (const asset of [this.assets.engine, ...this.assets.runtime, ...filesFor(this.group)]) {
      signal.throwIfAborted();
      if (!(await matchesResource(join(this.directory, asset.path), asset)))
        throw new Error("knowledge_integrity_failed");
    }
    if (this.disposed) throw new Error("knowledge_models_required");
    const library = this.assets.runtime.find((file) => !file.path.startsWith("licenses/"));
    if (!library) throw new Error("knowledge_runtime_missing");
    const child = spawn(
      join(this.directory, executable),
      [join(this.directory, library.path), this.directory, this.group],
      { windowsHide: true, stdio: "pipe" },
    );
    this.child = child;
    const failed = () => {
      if (this.child === child) this.close();
    };
    child.on("error", failed).on("close", failed);
    child.stdin.on("error", failed);
    child.stderr.resume();
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (this.child !== child) return;
      try {
        this.pending?.resolve(JSON.parse(line));
      } catch {
        failed();
      }
    });
    return child;
  }

  request(header: object, signal: AbortSignal, pixels?: Uint8Array) {
    const run = async () => {
      signal.throwIfAborted();
      clearTimeout(this.timer);
      const active = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
      const child = await this.start(active);
      const handles = [child, child.stdin, child.stdout, child.stderr];
      for (const handle of handles) process.ref(handle);
      const abort = () => this.close();
      try {
        active.throwIfAborted();
        active.addEventListener("abort", abort, { once: true });
        const reply = Promise.withResolvers<unknown>();
        this.pending = reply;
        child.stdin.write(JSON.stringify(header) + "\n");
        if (pixels) child.stdin.write(pixels);
        return await reply.promise;
      } catch (error) {
        active.throwIfAborted();
        throw error;
      } finally {
        active.removeEventListener("abort", abort);
        this.pending = undefined;
        for (const handle of handles) process.unref(handle);
        this.timer = setTimeout(() => this.close(), 60_000).unref();
      }
    };
    const response = this.tail.then(run);
    this.tail = response.then(
      () => {},
      () => {},
    );
    return response;
  }
}

const engines = new Map<string, Inference>();
export const closeKnowledgeModel = (directory: string) => {
  engines.get(resolve(directory))?.close(true);
  engines.delete(resolve(directory));
};

export const engineFor = (directory: string, assets: Installation, group: ModelGroup) => {
  const root = resolve(directory);
  const engine = engines.get(root) ?? new Inference(root, assets, group);
  engines.set(root, engine);
  return engine;
};

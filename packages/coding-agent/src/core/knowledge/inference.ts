import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { runtimeFiles } from "../onnx-runtime/files";
import { matchesResource } from "../resources/file-integrity";
import {
  embedding,
  executable,
  installedDirectory,
  modelFiles,
  platform,
  version,
  type Installation,
} from "./catalog";
import { knowledgeLimits } from "./limits";
import { removingModels } from "./model-storage";

export type KnowledgeModel = {
  id: string;
  embed: (texts: string[], signal: AbortSignal) => Promise<Float32Array[]>;
  query: (text: string, signal: AbortSignal) => Promise<Float32Array>;
  rank: (query: string, texts: string[], signal: AbortSignal) => Promise<number[]>;
};

export const installed = (directory: string): Installation | undefined => {
  if (removingModels(directory)) return;
  try {
    const data: Installation = JSON.parse(readFileSync(join(directory, "active.json"), "utf8"));
    if (
      data.version !== version ||
      data.engine.path !== executable ||
      !data.runtime.length ||
      runtimeFiles(data.runtime, platform).length !== data.runtime.length
    )
      return;
    for (const file of [data.engine, ...data.runtime, ...modelFiles]) {
      const stat = lstatSync(join(directory, file.path));
      if (!stat.isFile() || stat.size !== file.bytes) return;
    }
    return data;
  } catch {
    return;
  }
};

class Inference {
  private child?: ChildProcessWithoutNullStreams;
  private disposed = false;
  private timer?: NodeJS.Timeout;
  private tail = Promise.resolve();
  private indexing = Promise.resolve();

  private pending?: { resolve: (data: number[][]) => void; reject: (error: Error) => void };

  // Let an interactive query enter the engine between background batches.
  embed(texts: string[], signal: AbortSignal) {
    const work = this.indexing.then(() => this.request(texts, signal));
    this.indexing = work.then(
      () => {},
      () => {},
    );
    return work;
  }

  constructor(
    private readonly directory: string,
    private readonly assets: Installation,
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
    for (const asset of [this.assets.engine, ...this.assets.runtime, ...modelFiles]) {
      signal.throwIfAborted();
      if (!(await matchesResource(join(this.directory, asset.path), asset)))
        throw new Error("knowledge_integrity_failed");
    }
    if (this.disposed) throw new Error("knowledge_models_required");
    const library = this.assets.runtime.find((file) => !file.path.startsWith("licenses/"));
    if (!library) throw new Error("knowledge_runtime_missing");
    const child = spawn(
      join(this.directory, executable),
      [join(this.directory, library.path), this.directory],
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

  request(texts: string[], signal: AbortSignal, query?: string) {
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
        const reply = Promise.withResolvers<number[][]>();
        this.pending = reply;
        child.stdin.write(
          JSON.stringify({ operation: query === undefined ? "embed" : "rank", texts, query }) +
            "\n",
        );
        const data = await reply.promise;
        const expected = query === undefined ? embedding.dimensions : 1;
        if (
          !Array.isArray(data) ||
          data.length !== texts.length ||
          data.some(
            (row) => !Array.isArray(row) || row.length !== expected || !row.every(Number.isFinite),
          )
        )
          throw new Error("Invalid inference output");
        return data;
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

const modelFor = (engine: Inference): KnowledgeModel => {
  return {
    id: embedding.id,
    embed: async (texts, signal) =>
      (
        await engine.embed(
          texts.map((text) => embedding.passagePrefix + text),
          signal,
        )
      ).map((v) => Float32Array.from(v)),
    query: async (text, signal) =>
      Float32Array.from((await engine.request([embedding.queryPrefix + text], signal))[0]!),
    rank: async (query, texts, signal) => {
      const scores: number[] = [];
      for (let start = 0; start < texts.length; start += knowledgeLimits.batchSize) {
        const result = await engine.request(
          texts.slice(start, start + knowledgeLimits.batchSize),
          signal,
          query,
        );
        scores.push(...result.map((row) => row[0]!));
      }
      return scores;
    },
  };
};

export const localKnowledgeModel = (agentDir: string) => {
  const directory = installedDirectory(agentDir);
  const assets = installed(directory);
  if (!assets) return;
  const root = resolve(directory);
  const engine = engines.get(root) ?? new Inference(root, assets);
  engines.set(root, engine);
  return modelFor(engine);
};

// A warm engine skips file checks. Probe a fresh one without interrupting live queries.
export const verifyKnowledgeModel = async (
  directory: string,
  assets: Installation,
  signal: AbortSignal,
) => {
  const engine = new Inference(resolve(directory), assets);
  try {
    const model = modelFor(engine);
    await model.query("test", signal);
    await model.rank("test", ["test"], signal);
    signal.throwIfAborted();
  } finally {
    engine.close(true);
  }
};

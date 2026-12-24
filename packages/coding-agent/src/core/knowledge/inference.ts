import { readFileSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { Inference, engineFor } from "./engine";
import { runtimeFiles } from "../onnx-runtime/files";
import {
  embedding,
  executable,
  installedDirectory,
  filesFor,
  type ModelGroup,
  platform,
  supportsEngine,
  modelVersions,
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

export const installed = (
  directory: string,
  group: ModelGroup = "search",
): Installation | undefined => {
  if (removingModels(directory)) return;
  try {
    const data: Installation = JSON.parse(readFileSync(join(directory, "active.json"), "utf8"));
    if (
      !supportsEngine(group, data.version) ||
      (data.modelVersion !== undefined && data.modelVersion !== modelVersions[group]) ||
      data.engine.path !== executable ||
      !data.runtime.length ||
      runtimeFiles(data.runtime, platform).length !== data.runtime.length
    )
      return;
    for (const file of [data.engine, ...data.runtime, ...filesFor(group)]) {
      const stat = lstatSync(join(directory, file.path));
      if (!stat.isFile() || stat.size !== file.bytes) return;
    }
    return data;
  } catch {
    return;
  }
};

const modelFor = (engine: Inference): KnowledgeModel => {
  const request = async (texts: string[], signal: AbortSignal, query?: string) => {
    const data = await engine.request(
      { operation: query === undefined ? "embed" : "rank", texts, query },
      signal,
    );
    const expected = query === undefined ? embedding.dimensions : 1;
    if (
      !Array.isArray(data) ||
      data.length !== texts.length ||
      data.some(
        (row) => !Array.isArray(row) || row.length !== expected || !row.every(Number.isFinite),
      )
    )
      throw new Error("Invalid inference output");
    return data as number[][];
  };
  return {
    id: embedding.id,
    embed: async (texts, signal) =>
      (
        await engine.index(() =>
          request(
            texts.map((text) => embedding.passagePrefix + text),
            signal,
          ),
        )
      ).map((v) => Float32Array.from(v)),
    query: async (text, signal) =>
      Float32Array.from((await request([embedding.queryPrefix + text], signal))[0]!),
    rank: async (query, texts, signal) => {
      const scores: number[] = [];
      for (let start = 0; start < texts.length; start += knowledgeLimits.batchSize) {
        const result = await request(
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
  return modelFor(engineFor(directory, assets, "search"));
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

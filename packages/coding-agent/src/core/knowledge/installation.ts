import { chmod, copyFile, mkdir, readFile, rename, rm, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { runtimeFiles } from "../onnx-runtime/files";
import { hasOnnxRuntime, installOnnxRuntime } from "../onnx-runtime/store";
import { acquireDirectoryLock } from "../resources/directory-lock";
import { matchesResource } from "../resources/file-integrity";
import { extractComponent } from "../voice/resources/archive";
import { downloadResource } from "../voice/resources/download";
import { voiceReleaseBase } from "../voice/resources/release-version";
import { createKnowledgeModel, closeKnowledgeModel } from "../model-runtime";
import {
  executable,
  installedDirectory,
  modelFiles,
  platform,
  release,
  version,
  type Asset,
} from "./catalog";

const runtimeRelease = voiceReleaseBase();
const runtimeName = "onnxruntime-" + platform + ".tar.gz";
type Descriptor = {
  platform: string;
  schemaVersion: number;
  archive: Asset & { url: string; expandedBytes: number };
  files: Asset[];
};
export type InstallProgress = {
  received: number;
  total: number;
  current: string;
  files: Readonly<Record<string, number>>;
};

class TemporaryResponseError extends Error {}

const retryDownload = async <T>(signal: AbortSignal, download: () => Promise<T>): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await download();
    } catch (error) {
      signal.throwIfAborted();
      const transient =
        error instanceof TemporaryResponseError ||
        error instanceof TypeError ||
        (error instanceof Error &&
          (error.name === "TimeoutError" ||
            error.cause instanceof TypeError ||
            error.message === "voice_download_incomplete"));
      if (!transient || attempt >= 2) throw error;
      await delay(500 * 2 ** attempt, undefined, { signal });
    }
  }
};

const fetchDescriptor = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    if (response.status === 408 || response.status === 429 || response.status >= 500)
      throw new TemporaryResponseError("assets_unavailable");
    throw new Error("assets_unavailable");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 64 * 1024) throw new Error("invalid_manifest");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }

  return Buffer.concat(chunks).toString("utf8");
};

const descriptor = async <T>(
  name: string,
  base: string,
  signal: AbortSignal,
  local?: string,
): Promise<T> => {
  const text = local
    ? await readFile(join(local, name), "utf8")
    : await retryDownload(signal, () => fetchDescriptor(base + name, signal));
  return JSON.parse(text);
};

const valid = (asset: Asset) =>
  Number.isSafeInteger(asset?.bytes) &&
  asset.bytes > 0 &&
  asset.bytes <= 512 * 1024 * 1024 &&
  typeof asset.sha256 === "string" &&
  /^[a-f0-9]{64}$/.test(asset.sha256);

export const installModels = async (
  agentDir: string,
  signal: AbortSignal,
  progress: (data: InstallProgress) => void,
  local?: string,
) => {
  const root = installedDirectory(agentDir);
  const stage = root + ".partial";
  const releaseLock = acquireDirectoryLock(root + ".install");
  try {
    signal.throwIfAborted();
    const engine = await descriptor<Asset>(executable + ".json", release, signal, local);
    if (!valid(engine) || engine.path !== executable) throw new Error("invalid_manifest");
    const runtime = await descriptor<Descriptor>(
      "reviewed-onnxruntime-" + platform + ".json",
      runtimeRelease,
      signal,
      local,
    );
    const { archive, files } = runtime;
    if (
      runtime.platform !== platform ||
      runtime.schemaVersion !== 1 ||
      !valid(archive) ||
      archive.url !== runtimeRelease + runtimeName ||
      !Array.isArray(files) ||
      !files.length ||
      files.length > 24 ||
      files.some((f) => !valid(f) || typeof f.path !== "string") ||
      runtimeFiles(files, platform).length !== files.length ||
      new Set(files.map((f) => f.path)).size !== files.length ||
      files.reduce((sum, f) => sum + f.bytes, 0) !== archive.expandedBytes ||
      archive.expandedBytes > 512 * 1024 * 1024
    )
      throw new Error("invalid_manifest");
    await mkdir(stage, { recursive: true, mode: 0o700 });
    const cached = await hasOnnxRuntime(agentDir, files, true);
    const assets = [engine, ...modelFiles];
    const total = assets.reduce((sum, file) => sum + file.bytes, cached ? 0 : archive.bytes);
    const received: Record<string, number> = {};
    let completed = 0;
    const missing = [];
    for (const asset of assets) {
      const target = join(stage, asset.path);
      if (!(await matchesResource(target, asset))) {
        if (!(await matchesResource(join(root, asset.path), asset))) {
          missing.push(asset);
          continue;
        }
        await rm(target, { force: true });
        await copyFile(join(root, asset.path), target);
      }
      received[asset.path] = asset.bytes;
      completed += asset.bytes;
    }
    const disk = await statfs(stage);
    if (disk.bavail * disk.bsize < total - completed + (cached ? 0 : archive.expandedBytes))
      throw new Error("disk_space");
    const obtain = async (asset: Asset, base = release) => {
      const target = join(stage, asset.path);
      const report = (bytes: number) => {
        received[asset.path] = bytes;
        progress({
          current: asset.path,
          received: completed + bytes,
          total,
          files: { ...received },
        });
      };
      signal.throwIfAborted();
      report(0);
      await rm(target, { force: true });
      if (local) await copyFile(join(local, asset.path), target);
      else
        await retryDownload(signal, () =>
          downloadResource({ ...asset, url: base + asset.path }, target, signal, report),
        );
      if (!(await matchesResource(target, asset))) throw new Error("invalid_resource");
      report(asset.bytes);
      completed += asset.bytes;
    };
    for (const asset of missing) await obtain(asset);
    if (process.platform !== "win32") await chmod(join(stage, executable), 0o700);
    for (const file of files) await rm(join(stage, file.path), { force: true });
    await installOnnxRuntime(agentDir, files, stage, signal, async (target) => {
      await obtain({ ...archive, path: runtimeName }, runtimeRelease);
      const bundle = join(stage, runtimeName);
      await extractComponent(bundle, target, { files }, signal);
      await rm(bundle);
    });
    const activation = { version, engine, runtime: files };
    progress({ current: "verify", received: total, total, files: received });
    const model = createKnowledgeModel(stage, activation);
    try {
      await model.query("test", signal);
      await model.rank("test", ["test"], signal);
    } finally {
      closeKnowledgeModel(stage);
    }
    signal.throwIfAborted();
    await writeFile(join(stage, "active.json"), JSON.stringify(activation), { mode: 0o600 });
    closeKnowledgeModel(root);
    const previous = root + ".previous";
    await rm(previous, { recursive: true, force: true });
    await rename(root, previous).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    try {
      await rename(stage, root);
    } catch (error) {
      await rename(previous, root).catch(() => {});
      throw error;
    }
    await rm(previous, { recursive: true, force: true });
  } finally {
    releaseLock();
  }
};

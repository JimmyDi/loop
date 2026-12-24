import { chmod, copyFile, mkdir, readFile, rename, rm, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { closeKnowledgeModel, verifyKnowledgeModel } from "../model-runtime";
import { runtimeFiles } from "../onnx-runtime/files";
import { hasOnnxRuntime, installOnnxRuntime } from "../onnx-runtime/store";
import { downloadResource } from "../resources/download";
import { ResourceDownloadError } from "../resources/download-error";
import { downloadManifest, parseManifest } from "../resources/download-manifest";
import { releaseDownloads } from "../resources/download-policy";
import { matchesResource } from "../resources/file-integrity";
import { extractComponent } from "../voice/resources/archive";
import { voiceReleaseBase } from "../voice/resources/release-version";
import {
  executable,
  installedDirectory,
  modelFiles,
  platform,
  release,
  version,
  type Asset,
} from "./catalog";
import { installed } from "./inference";
import { lockModelStorage } from "./model-storage";

const descriptorPolicy = {
  ...releaseDownloads,
  maxBytes: 64 * 1024,
  timeoutMs: 30_000,
};

const maxAssetBytes = 512 * 1024 * 1024;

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

const descriptor = async <T>(
  name: string,
  base: string,
  signal: AbortSignal,
  local?: string,
): Promise<T> => {
  const value = local
    ? parseManifest(await readFile(join(local, name), "utf8"))
    : await downloadManifest(base + name, descriptorPolicy, signal);
  if (!value || typeof value !== "object") throw new ResourceDownloadError("invalid_manifest");
  return value as T;
};

const valid = (asset: Asset) =>
  Number.isSafeInteger(asset?.bytes) &&
  asset.bytes > 0 &&
  asset.bytes <= maxAssetBytes &&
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
  const { release: releaseLock } = lockModelStorage(agentDir);
  try {
    signal.throwIfAborted();
    // Explicit imports must still use the supplied engine and runtime descriptors.
    const current = local ? undefined : installed(root);
    if (current) {
      const files = Object.fromEntries(modelFiles.map((file) => [file.path, file.bytes]));
      const total = modelFiles.reduce((sum, file) => sum + file.bytes, 0);
      progress({ current: "verify", received: total, total, files });
      try {
        await verifyKnowledgeModel(root, current, signal);
        return;
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof Error && error.message === "knowledge_integrity_failed"))
          throw error;
        progress({ current: "prepare", received: 0, total, files: {} });
      }
    }
    const engine = await descriptor<Asset>(executable + ".json", release, signal, local);
    if (!valid(engine) || engine.path !== executable)
      throw new ResourceDownloadError("invalid_manifest");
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
      archive.expandedBytes > maxAssetBytes
    )
      throw new ResourceDownloadError("invalid_manifest");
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
      throw new ResourceDownloadError("disk_space");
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
      if (local) {
        await copyFile(join(local, asset.path), target);
        if (!(await matchesResource(target, asset)))
          throw new ResourceDownloadError("invalid_resource");
      } else {
        await downloadResource({ ...asset, url: base + asset.path }, target, signal, report);
      }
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
    await verifyKnowledgeModel(stage, activation, signal);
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

import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import { runtimeFiles } from "../../onnx-runtime/files";
import { hasOnnxRuntime, installOnnxRuntime } from "../../onnx-runtime/store";
import { extractComponent } from "./archive";
import { downloadResource } from "./download";
import { componentDirectory } from "./resource-paths";
import type { VoiceComponent } from "./resource-types";
import { splitEngineFiles } from "./runtime-archive";

const platform = process.platform + "-" + process.arch;

export const runtimeDownloadBytes = async (root: string, component: VoiceComponent) => {
  if (!component.runtimeArchive) return 0;
  const files = runtimeFiles(component.files, platform);
  // A failed cache lookup should not prevent managing an existing activation.
  const cached = await hasOnnxRuntime(dirname(root), files).catch(() => false);
  return cached ? 0 : component.runtimeArchive.bytes;
};

// Populate the shared store from verified legacy bundles and trusted local imports.
export const seedVoiceRuntime = async (
  root: string,
  component: VoiceComponent,
  signal = AbortSignal.timeout(15_000),
) => {
  if (component.kind !== "engine") return;
  const files = runtimeFiles(component.files, platform);
  if (!files.length || (await hasOnnxRuntime(dirname(root), files))) return;
  await installOnnxRuntime(dirname(root), files, componentDirectory(root, component), signal);
};

export const stageVoiceArchive = async (
  root: string,
  component: VoiceComponent,
  staging: string,
  signal: AbortSignal,
  progress: (received: number, total: number) => void,
) => {
  const archive = component.archive!;
  const dependency = component.runtimeArchive;
  const { engine, runtime } = dependency
    ? splitEngineFiles(component.files, platform)
    : { engine: component.files, runtime: [] };
  let received = 0;
  if (dependency) {
    await installOnnxRuntime(dirname(root), runtime, staging, signal, async (target) => {
      const path = join(root, "staging", dependency.sha256 + ".tar.gz");
      await downloadResource({ path: "runtime.tar.gz", ...dependency }, path, signal, (bytes) =>
        progress(bytes, archive.bytes + dependency.bytes),
      );
      try {
        await extractComponent(path, target, { ...component, files: runtime }, signal);
      } finally {
        await rm(path, { force: true });
      }
      received = dependency.bytes;
    });
  }
  const path = staging + ".tar.gz";
  await downloadResource({ path: "bundle.tar.gz", ...archive }, path, signal, (bytes) =>
    progress(bytes + received, archive.bytes + received),
  );
  try {
    await extractComponent(path, staging, { ...component, files: engine }, signal);
  } finally {
    await rm(path, { force: true });
  }
};

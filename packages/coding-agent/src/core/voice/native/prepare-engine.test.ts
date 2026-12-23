import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test, vi } from "vitest";

import { voicePlatform } from "../resources/catalog";
import { componentPresent } from "../resources/component-integrity";
import { installVoicePackage } from "../resources/install-package";
import { componentDirectory } from "../resources/resource-paths";
import type { VoiceResourceOperationState } from "../resources/resource-types";
import { runtimeDownloadBytes } from "../resources/runtime-install";
import { VoiceResourceManager } from "../voice-resource-manager";
import { writeEngineManifest } from "./engine-manifest";
import { reviewedReleaseComponent } from "./release-assets";

test.skipIf(!voicePlatform())(
  "packs and verifies separate engine and runtime assets, then skips a cached runtime",
  async () => {
    const target = voicePlatform()!;
    const root = await mkdtemp(join(tmpdir(), "voice-package-"));
    const source = join(root, "source");
    const manager = new VoiceResourceManager(root);
    const executable = process.platform === "win32" ? "loop-voice.exe" : "loop-voice";
    const library =
      process.platform === "win32"
        ? "onnxruntime.dll"
        : process.platform === "darwin"
          ? "lib/libonnxruntime.dylib"
          : "lib/libonnxruntime.so.1";
    try {
      for (const path of [library, executable, "licenses/onnxruntime.txt"]) {
        const file = join(source, path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, "synthetic " + path);
      }
      await writeEngineManifest({ output: source, target, executable });
      const packer = fileURLToPath(new URL("./prepare-engine.ts", import.meta.url));
      await promisify(execFile)(process.execPath, ["--import", "tsx", packer, source, root]);
      const metadata = JSON.parse(
        await readFile(join(root, "reviewed-engine-" + target + ".json"), "utf8"),
      );
      const review = (item: unknown) => reviewedReleaseComponent(root, "voice-v2.0.0", item);
      const component = await review(metadata);
      expect(component.archive!.expandedBytes).toBe(Buffer.byteLength("synthetic " + executable));
      await expect(review({ ...metadata, runtimeArchive: undefined })).rejects.toThrow(
        "Missing ONNX Runtime",
      );
      await expect(
        review({
          ...metadata,
          runtimeArchive: { ...metadata.runtimeArchive, sha256: "f".repeat(64) },
        }),
      ).rejects.toThrow("archive integrity");
      const dependencies = new Map([
        [component.runtimeArchive!.url, metadata.runtimeArchive.filename],
        [component.archive!.url, metadata.archive.filename],
      ]);
      const fetcher = vi.fn(
        async (url: URL) =>
          new Response(new Uint8Array(await readFile(join(root, dependencies.get(url.href)!)))),
      );
      vi.stubGlobal("fetch", fetcher);
      const state: VoiceResourceOperationState = { phase: "installing", packages: {} };
      const install = () =>
        installVoicePackage(
          manager.directory,
          component,
          undefined,
          state,
          new AbortController().signal,
        );
      const bytes = component.runtimeArchive!.bytes + component.archive!.bytes;
      await install();
      expect(state.download).toEqual({ received: bytes, total: bytes });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(await componentPresent(manager.directory, component, true)).toBe(true);
      await manager.uninstall();
      expect(await runtimeDownloadBytes(manager.directory, component)).toBe(0);
      await install();
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(state.download?.total).toBe(component.archive!.bytes);
      const path = join(componentDirectory(manager.directory, component), library);
      expect(await readFile(path, "utf8")).toBe("synthetic " + library);
      await rm(path);
      await install();
      expect(await componentPresent(manager.directory, component, true)).toBe(true);
      expect(
        fetcher.mock.calls.filter(([url]) => url.href === component.runtimeArchive!.url),
      ).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
      await rm(root, { recursive: true, force: true });
    }
  },
);

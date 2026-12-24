import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { voiceReleaseBase } from "../voice/resources/release-version";
import { executable, platform } from "./catalog";
import { installModels } from "./installation";

test("retries temporary manifest failures and stops on permanent errors", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  const fetcher = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ path: "wrong" }))
    .mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const install = () => installModels(root, new AbortController().signal, vi.fn());
    await expect(install()).rejects.toThrow("invalid_manifest");
    expect(fetcher).toHaveBeenCalledTimes(3);
    await expect(install()).rejects.toThrow("assets_unavailable");
    expect(fetcher).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects incompatible runtime manifests and corrupt executables before starting inference", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const digest = { bytes: 1, sha256: "0".repeat(64) };
    const descriptor = join(root, "reviewed-onnxruntime-" + platform + ".json");
    const path =
      process.platform === "win32"
        ? "onnxruntime.dll"
        : process.platform === "darwin"
          ? "lib/libonnxruntime.dylib"
          : "lib/libonnxruntime.so";
    const runtime = {
      schemaVersion: 1,
      platform,
      files: [{ path, ...digest }],
      archive: {
        ...digest,
        expandedBytes: 1,
        url: voiceReleaseBase() + "onnxruntime-" + platform + ".tar.gz",
      },
    };
    await writeFile(
      join(root, executable + ".json"),
      JSON.stringify({ ...digest, path: executable }),
    );
    await writeFile(join(root, executable), "x");
    await writeFile(descriptor, JSON.stringify({ ...runtime, platform: "other" }));
    const progress = vi.fn();
    const install = () => installModels(root, new AbortController().signal, progress, root);
    await expect(install()).rejects.toThrow("invalid_manifest");
    expect(progress).not.toHaveBeenCalled();
    await writeFile(descriptor, JSON.stringify(runtime));
    await expect(install()).rejects.toThrow("invalid_resource");
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ current: executable, received: 0 }),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

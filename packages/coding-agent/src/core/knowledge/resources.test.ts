import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { voiceReleaseBase } from "../voice/resources/release-version";
import { executable, platform } from "./catalog";
import { KnowledgeResources } from "./resources";

test("requires explicit installation and can pause and retry without exposing a partial model", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(
      async (_, init) =>
        new Promise((_, reject) => {
          const signal = init!.signal!;
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ path: "wrong" }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const resources = new KnowledgeResources(dir);
    expect(resources.status()).toMatchObject({
      phase: "idle",
      installed: false,
      components: [
        { role: "embedding", name: "multilingual-e5-small" },
        { role: "reranking", name: "mmarco-mMiniLMv2-L12-H384-v1" },
      ],
    });
    expect(fetcher).not.toHaveBeenCalled();
    const work = resources.install();
    expect(resources.status().phase).toBe("installing");
    await expect(resources.install()).rejects.toThrow("busy");
    resources.pause();
    await expect(work).rejects.toThrow();
    expect(resources.status()).toMatchObject({ phase: "paused", installed: false });
    await expect(resources.install()).rejects.toThrow("assets_unavailable");
    expect(resources.status()).toMatchObject({ phase: "error", error: "assets_unavailable" });
    await expect(resources.install()).rejects.toThrow("invalid_manifest");
    expect(resources.status()).toMatchObject({ phase: "error", installed: false });
  } finally {
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});

test("resumes only the interrupted model and keeps progress separate from the engine", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  const digest = { bytes: 1, sha256: createHash("sha256").update("x").digest("hex") };
  const path =
    process.platform === "win32"
      ? "onnxruntime.dll"
      : process.platform === "darwin"
        ? "lib/libonnxruntime.dylib"
        : "lib/libonnxruntime.so";
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ path: executable, ...digest }))
    .mockResolvedValueOnce(
      Response.json({
        schemaVersion: 1,
        platform,
        files: [{ path, ...digest }],
        archive: {
          ...digest,
          expandedBytes: 1,
          url: voiceReleaseBase() + "onnxruntime-" + platform + ".tar.gz",
        },
      }),
    )
    .mockImplementationOnce(async () => {
      vi.advanceTimersByTime(35 * 60_000);
      return new Response("x");
    })
    .mockImplementationOnce(async () => {
      vi.advanceTimersByTime(35 * 60_000);
      return new Response("partial");
    })
    .mockRejectedValueOnce(new TypeError("fetch failed"))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetcher);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const resources = new KnowledgeResources(dir);
    await expect(resources.install()).rejects.toThrow("voice_download_failed");
    expect(fetcher).toHaveBeenCalledTimes(6);
    for (const [url, options] of fetcher.mock.calls.slice(4)) {
      expect(String(url)).toBe(String(fetcher.mock.calls[3]![0]));
      expect(new Headers(options?.headers).get("range")).toBe("bytes=7-");
    }
    expect(resources.status()).toMatchObject({
      phase: "error",
      installed: false,
      progress: { received: 8 },
      components: [
        { role: "embedding", received: 7, active: true },
        { role: "reranking", received: 0, active: false },
      ],
    });
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});

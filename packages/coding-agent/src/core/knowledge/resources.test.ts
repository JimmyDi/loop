import { createHash } from "node:crypto";
import {
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test, vi } from "vitest";
import * as runtime from "../model-runtime";
import { voiceReleaseBase } from "../voice/resources/release-version";
import { executable, installedDirectory, modelFiles, platform, version } from "./catalog";
import { KnowledgeOcr, KnowledgeResources } from "./resources";

const runtimePath =
  process.platform === "win32"
    ? "onnxruntime.dll"
    : process.platform === "darwin"
      ? "lib/libonnxruntime.dylib"
      : "lib/libonnxruntime.so";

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
    await expect(resources.uninstall()).rejects.toThrow("knowledge_install_busy");
    await expect(new KnowledgeResources(dir).uninstall()).rejects.toThrow("resource_lock_busy");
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
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ path: executable, ...digest }))
    .mockResolvedValueOnce(
      Response.json({
        schemaVersion: 1,
        platform,
        files: [{ path: runtimePath, ...digest }],
        archive: {
          ...digest,
          expandedBytes: 1,
          url: voiceReleaseBase() + "onnxruntime-" + platform + ".tar.gz",
        },
      }),
    )
    .mockResolvedValueOnce(new Response("x"))
    .mockImplementationOnce(async () => {
      // More than one hour overall, with progress well inside each transfer's idle limit.
      let remaining = 130;
      return new Response(
        new ReadableStream(
          {
            pull(controller) {
              if (!remaining--) return controller.close();
              vi.advanceTimersByTime(30_000);
              controller.enqueue(new Uint8Array([1]));
            },
          },
          { highWaterMark: 0 },
        ),
      );
    })
    .mockRejectedValueOnce(new TypeError("fetch failed"))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetcher);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const resources = new KnowledgeResources(dir);
    await expect(resources.install()).rejects.toThrow("assets_unavailable");
    expect(fetcher).toHaveBeenCalledTimes(6);
    for (const [url, options] of fetcher.mock.calls.slice(4)) {
      expect(String(url)).toBe(String(fetcher.mock.calls[3]![0]));
      expect(new Headers(options?.headers).get("range")).toBe("bytes=130-");
    }
    expect(resources.status()).toMatchObject({
      phase: "error",
      installed: false,
      error: "assets_unavailable",
      progress: { received: 131 },
      components: [
        { role: "embedding", received: 130, active: true },
        { role: "reranking", received: 0, active: false },
      ],
    });
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});

const createInstallation = async (dir: string) => {
  const root = installedDirectory(dir);
  const models = join(dir, "knowledge", "models");
  const shared = join(dir, "runtime", "onnxruntime", runtimePath);
  const runtime = join(root, runtimePath);
  await mkdir(dirname(shared), { recursive: true });
  await mkdir(dirname(runtime), { recursive: true });
  await writeFile(shared, "x");
  await link(shared, runtime);
  for (const asset of modelFiles) {
    const file = await open(join(root, asset.path), "w");
    try {
      await file.truncate(asset.bytes);
    } finally {
      await file.close();
    }
  }
  const digest = { bytes: 1, sha256: createHash("sha256").update("x").digest("hex") };
  await writeFile(join(root, executable), "x");
  await writeFile(
    join(root, "active.json"),
    JSON.stringify({
      version,
      engine: { path: executable, ...digest },
      runtime: [{ path: runtimePath, ...digest }],
    }),
  );
  return { root, models, shared };
};

test("repair verifies a complete installation offline and recovers from a failed probe", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetcher);
  const verify = vi.spyOn(runtime, "verifyKnowledgeModel");
  try {
    const { root } = await createInstallation(dir);
    const resources = new KnowledgeResources(dir);
    verify.mockRejectedValueOnce(new Error("knowledge_inference_failed"));
    await expect(resources.install()).rejects.toThrow("knowledge_inference_failed");
    expect(resources.status()).toMatchObject({ phase: "error", progress: { current: "verify" } });
    verify.mockResolvedValueOnce(undefined);
    const repair = resources.install();
    expect(resources.status()).toMatchObject({
      phase: "installing",
      progress: { current: "verify" },
    });
    await repair;
    expect(verify).toHaveBeenLastCalledWith(
      root,
      expect.objectContaining({ version }),
      expect.any(AbortSignal),
    );
    expect(resources.status()).toMatchObject({
      installed: true,
      phase: "idle",
      error: undefined,
      progress: undefined,
    });
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    verify.mockRestore();
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});

test("repair detects same-size corruption before requesting replacement assets", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const { root } = await createInstallation(dir);
    const resources = new KnowledgeResources(dir);
    await writeFile(join(root, executable), "y");
    expect(resources.status().installed).toBe(true);
    await expect(resources.install()).rejects.toThrow("assets_unavailable");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(resources.status()).toMatchObject({
      phase: "error",
      error: "assets_unavailable",
      progress: { current: "prepare" },
    });
  } finally {
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});

test("uninstall clears every local model version and partial download but keeps the shared runtime", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const resources = new KnowledgeResources(dir);
    const { root, models, shared } = await createInstallation(dir);
    await mkdir(join(models, "old"));
    await writeFile(join(models, "old", "weights"), "old");
    await mkdir(root + ".partial");
    await writeFile(join(root + ".partial", "download"), "partial");
    expect(resources.status().installed).toBe(true);
    const model = runtime.knowledgeModel(dir)!;
    const removing = resources.uninstall();
    expect(runtime.knowledgeModel(dir)).toBeUndefined();
    await expect(resources.install()).rejects.toThrow("knowledge_install_busy");
    await removing;
    await expect(model.query("test", new AbortController().signal)).rejects.toThrow(
      "knowledge_models_required",
    );
    expect(resources.status()).toMatchObject({
      phase: "idle",
      installed: false,
      progress: undefined,
      error: undefined,
    });
    await expect(stat(models)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(shared, "utf8")).toBe("x");
    await resources.uninstall();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("uninstall refuses a redirected model directory", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const target = join(dir, "other");
    await mkdir(target);
    await mkdir(join(dir, "knowledge"));
    await symlink(target, join(dir, "knowledge", "models"), "junction");
    await expect(new KnowledgeResources(dir).uninstall()).rejects.toThrow(
      "knowledge_model_path_invalid",
    );
    expect((await stat(target)).isDirectory()).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an existing search installation stays usable before and after an interrupted engine upgrade", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const { root } = await createInstallation(dir);
    const file = join(root, "active.json");
    const manifest = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, JSON.stringify({ ...manifest, version: "1.0.0" }));
    const resources = new KnowledgeResources(dir);
    expect(resources.status().installed).toBe(true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    await expect(resources.install()).rejects.toThrow("assets_unavailable");
    expect(resources.status().installed).toBe(true);
    await new KnowledgeOcr(dir).uninstall();
    expect(resources.status().installed).toBe(true);
  } finally {
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});

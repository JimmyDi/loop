import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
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
    expect(resources.status()).toMatchObject({ phase: "idle", installed: false });
    expect(resources.status().components.map((c) => c.role)).toEqual(["embedding", "reranking"]);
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

import { afterEach, expect, test, vi } from "vitest";

import { downloadManifest } from "./download-manifest";
import { releaseDownloads } from "./download-policy";

const manifestPolicy = {
  ...releaseDownloads,
  maxBytes: 32,
  timeoutMs: 10_000,
};

const manifest = (signal?: AbortSignal) =>
  downloadManifest("https://github.com/loop-test/resources/manifest.json", manifestPolicy, signal);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("retries transient HTTP responses and parses only the successful manifest", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 408 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ version: 1 }));
  vi.stubGlobal("fetch", fetcher);
  expect(await manifest()).toEqual({ version: 1 });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test.each([
  [new Response("{invalid"), "invalid_manifest"],
  [new Response("x".repeat(33)), "invalid_manifest"],
  [new Response("{}", { headers: { "content-length": "1000" } }), "invalid_manifest"],
  [
    new Response(null, { status: 302, headers: { location: "https://example.test/data" } }),
    "download_source_rejected",
  ],
] as const)("rejects invalid manifest responses without retrying ($1)", async (response, code) => {
  const fetcher = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetcher);
  await expect(manifest()).rejects.toMatchObject({ code, retryable: false });
  expect(fetcher).toHaveBeenCalledOnce();
});

test("cancels a retry delay immediately when the user pauses", async () => {
  const stop = new AbortController();
  const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  const download = manifest(stop.signal);
  await new Promise<void>((resolve) => setImmediate(resolve));
  stop.abort();
  await expect(download).rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).toHaveBeenCalledOnce();
});

test("each timed-out attempt has its own deadline and releases its stream", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const cancel = vi.fn();
  const fetcher = vi.fn(
    async () =>
      new Response(
        new ReadableStream({
          start() {
            setImmediate(() => vi.advanceTimersByTime(manifestPolicy.timeoutMs));
          },
          cancel,
        }),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  await expect(manifest()).rejects.toMatchObject({ code: "download_timeout" });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(cancel).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

test("a manifest can use an independent source, retry schedule and redirect budget", async () => {
  const url = "https://catalog.example.test/index.json";
  const policy = {
    ...manifestPolicy,
    redirectsByOrigin: { "https://catalog.example.test": [] },
    retryDelaysMs: [0],
    maxRedirects: 0,
  };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ version: 2 }))
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/next" } }));
  vi.stubGlobal("fetch", fetcher);
  expect(await downloadManifest(url, policy)).toEqual({ version: 2 });
  await expect(downloadManifest(url, policy)).rejects.toThrow("download_redirect_limit");
  await expect(downloadManifest(url, manifestPolicy)).rejects.toThrow("download_source_rejected");
  expect(fetcher).toHaveBeenCalledTimes(3);
});

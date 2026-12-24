import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";

import { createFileDownloader, downloadResource } from "./download";
import { downloadDefaults, releaseDownloads } from "./download-policy";

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});
const fixture = async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-resource-download-"));
  directories.push(root);
  const bytes = Buffer.from("synthetic resource");
  const file = {
    url: "https://github.com/loop-test/resources/releases/download/v1/model.onnx",
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  return { root, bytes, file, destination: join(root, "model.onnx") };
};

test("connection failures report a download error and retain the resumable partial file", async () => {
  const { destination, file } = await fixture();
  const fetcher = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    downloadResource(file, destination, new AbortController().signal, () => {}),
  ).rejects.toThrow("download_failed");
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect((await readFile(destination + ".partial")).length).toBe(0);
});

test("resumes partial resources only with exact range, then verifies the complete digest", async () => {
  const { bytes, file, destination } = await fixture();
  await writeFile(destination + ".partial", bytes.subarray(0, 5));
  const fetcher = vi.fn(async (_url: URL, options: RequestInit) => {
    expect(new Headers(options.headers).get("range")).toBe("bytes=5-");
    return new Response(bytes.subarray(5), {
      status: 206,
      headers: {
        "content-range": "bytes 5-" + (bytes.length - 1) + "/" + bytes.length,
        "content-length": String(bytes.length - 5),
      },
    });
  });
  vi.stubGlobal("fetch", fetcher);
  await downloadResource(file, destination, new AbortController().signal, () => {});
  expect(await readFile(destination)).toEqual(bytes);
});

test("falls back to full download when the server ignores a range", async () => {
  const { bytes, file, destination } = await fixture();
  await writeFile(destination + ".partial", bytes.subarray(0, 5));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(bytes)),
  );
  await downloadResource(file, destination, new AbortController().signal, () => {});
  expect(await readFile(destination)).toEqual(bytes);
});

test("rejects mismatched data and removes its corrupt partial file", async () => {
  const { file, destination } = await fixture();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(Buffer.alloc(file.bytes))),
  );
  await expect(
    downloadResource(file, destination, new AbortController().signal, () => {}),
  ).rejects.toThrow("integrity");
  await expect(readFile(destination + ".partial")).rejects.toMatchObject({ code: "ENOENT" });
});

test("resumes through a configured CDN and verifies the digest", async () => {
  const { bytes, file, destination } = await fixture();
  const download = createFileDownloader({
    ...downloadDefaults,
    redirectsByOrigin: { "https://models.example.test": ["https://cdn.example.test"] },
    maxRedirects: 1,
    retryDelaysMs: [],
  });
  file.url = "https://models.example.test/model.onnx";
  const cdnUrl = "https://cdn.example.test/model.onnx";
  await writeFile(destination + ".partial", bytes.subarray(0, 5));
  const fetcher = vi.fn(async (url: URL, options: RequestInit) => {
    expect(options.redirect).toBe("manual");
    expect(new Headers(options.headers).get("range")).toBe("bytes=5-");
    if (url.href === file.url) {
      return new Response(null, { status: 302, headers: { location: cdnUrl } });
    }
    expect(url.href).toBe(cdnUrl);
    return new Response(bytes.subarray(5), {
      status: 206,
      headers: {
        "content-range": "bytes 5-" + (bytes.length - 1) + "/" + bytes.length,
        "content-length": String(bytes.length - 5),
      },
    });
  });
  vi.stubGlobal("fetch", fetcher);
  await download(file, destination, new AbortController().signal, () => {});
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(await readFile(destination)).toEqual(bytes);
});

const userInfoRedirect = new URL("https://release-assets.githubusercontent.com/model.onnx");
userInfoRedirect.username = "fixture";

test.each([
  "https://example.test/private",
  "https://release-assets.githubusercontent.com.example.test/model.onnx",
  "https://release-assets.githubusercontent.com:8443/model.onnx",
  "http://release-assets.githubusercontent.com/model.onnx",
  userInfoRedirect.href,
])("does not follow downloads to untrusted sources: %s", async (location) => {
  const { file, destination } = await fixture();
  const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location } }));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    downloadResource(file, destination, new AbortController().signal, () => {}),
  ).rejects.toThrow("source_rejected");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("retries a failed stream and a busy server at the last written byte", async () => {
  const { bytes, destination, file } = await fixture();
  const interrupted = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 5));
    },
    pull(controller) {
      controller.error(new TypeError("connection reset"));
    },
  });
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(interrupted))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      new Response(bytes.subarray(5), {
        status: 206,
        headers: { "content-range": "bytes 5-" + (bytes.length - 1) + "/" + bytes.length },
      }),
    );
  vi.stubGlobal("fetch", fetcher);
  const progress = vi.fn();
  await downloadResource(file, destination, new AbortController().signal, progress);
  expect(fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("range"))).toEqual([
    null,
    "bytes=5-",
    "bytes=5-",
  ]);
  expect(progress).toHaveBeenLastCalledWith(bytes.length);
  expect(await readFile(destination)).toEqual(bytes);
});

test.each([
  [206, { "content-range": "bytes 0-1/2" }, "download_range_invalid"],
  [200, { "content-length": "1" }, "download_size_invalid"],
  [404, {}, "assets_unavailable"],
  [403, {}, "download_failed"],
] as const)(
  "rejects bad HTTP %s responses without discarding the partial file",
  async (status, headers, code) => {
    const { bytes, destination, file } = await fixture();
    const partial = bytes.subarray(0, 5);
    await writeFile(destination + ".partial", partial);
    const fetcher = vi.fn(async () => new Response("x", { status, headers }));
    vi.stubGlobal("fetch", fetcher);
    await expect(
      downloadResource(file, destination, new AbortController().signal, vi.fn()),
    ).rejects.toMatchObject({ code });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(await readFile(destination + ".partial")).toEqual(partial);
  },
);

test("pausing during a pending read cancels the stream and preserves written bytes", async () => {
  const { bytes, destination, file } = await fixture();
  const stop = new AbortController();
  const cancel = vi.fn();
  const fetcher = vi.fn(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(0, 5));
          },
          cancel,
        }),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  await expect(
    downloadResource(file, destination, stop.signal, (received) => {
      if (received) setImmediate(() => stop.abort());
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(cancel).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(await readFile(destination + ".partial")).toEqual(bytes.subarray(0, 5));
});

test("does not retry local failures even if a progress callback throws a TypeError", async () => {
  const { bytes, destination, file } = await fixture();
  const fetcher = vi.fn(async () => new Response(bytes));
  vi.stubGlobal("fetch", fetcher);
  const failure = new TypeError("callback failed");
  await expect(
    downloadResource(file, destination, new AbortController().signal, (received) => {
      if (received) throw failure;
    }),
  ).rejects.toBe(failure);
  expect(fetcher).toHaveBeenCalledOnce();
  await expect(readFile(destination)).rejects.toMatchObject({ code: "ENOENT" });
});

test("a file with retries disabled keeps its partial on a transient error", async () => {
  const { file, destination, bytes } = await fixture();
  const partial = bytes.subarray(0, 4);
  await writeFile(destination + ".partial", partial);
  const download = createFileDownloader({ ...releaseDownloads, retryDelaysMs: [] });
  const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    download(file, destination, new AbortController().signal, vi.fn()),
  ).rejects.toMatchObject({ status: 503 });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(await readFile(destination + ".partial")).toEqual(partial);
});

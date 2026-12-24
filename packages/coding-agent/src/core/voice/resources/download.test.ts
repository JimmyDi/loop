import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

import { ResourceDownloadError } from "../../resources/download-error";
import { downloadResource, voiceResourceError } from "./download";

test("maps shared resource failures to safe Voice errors for packages and installations", () => {
  expect(voiceResourceError(new ResourceDownloadError("assets_unavailable", 404))).toBe(
    "voice_resource_asset_unavailable",
  );
  expect(voiceResourceError(new ResourceDownloadError("download_timeout"))).toBe(
    "voice_download_timeout",
  );
  expect(voiceResourceError(new ResourceDownloadError("resource_integrity_failed"))).toBe(
    "voice_resource_integrity_failed",
  );
  expect(voiceResourceError(new Error("voice_resource_path_invalid"))).toBe(
    "voice_resource_path_invalid",
  );
  expect(voiceResourceError(new Error("untrusted diagnostic"))).toBe(
    "voice_resource_operation_failed",
  );
});

test("pinned model redirects work only for their own source and retain the Range header", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-model-source-"));
  const path = join(root, "model.onnx");
  const bytes = Buffer.from("synthetic model");
  const file = {
    url: "https://huggingface.co/loop-test/model/resolve/v1/model.onnx",
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const redirect = () =>
    new Response(null, {
      status: 302,
      headers: { location: "https://us.aws.cdn.hf.co/model.onnx" },
    });
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(redirect())
    .mockResolvedValueOnce(redirect())
    .mockResolvedValueOnce(
      new Response(bytes.subarray(5), {
        status: 206,
        headers: { "content-range": "bytes 5-" + (bytes.length - 1) + "/" + bytes.length },
      }),
    );
  vi.stubGlobal("fetch", fetcher);
  const signal = new AbortController().signal;
  try {
    await writeFile(path + ".partial", bytes.subarray(0, 5));
    const release = { ...file, url: "https://github.com/loop-test/resources/model.onnx" };
    await expect(downloadResource(release, path, signal, vi.fn())).rejects.toThrow(
      "source_rejected",
    );
    expect(fetcher).toHaveBeenCalledOnce();
    await downloadResource(file, path, signal, vi.fn());
    expect(new Headers(fetcher.mock.calls[2]![1]?.headers).get("range")).toBe("bytes=5-");
    expect(await readFile(path)).toEqual(bytes);
  } finally {
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  }
});

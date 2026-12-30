import { constants } from "node:fs";
import { lstat, open, rename, unlink, type FileHandle } from "node:fs/promises";

import { ResourceDownloadError } from "./download-error";
import { type DownloadPolicy, releaseDownloads } from "./download-policy";
import { fetchResource, readResourceBody, retryDownload } from "./download-request";
import { hashFile } from "./file-integrity";

type ResourceFile = { url: string; bytes: number; sha256: string };

const transfer = async (
  policy: DownloadPolicy,
  resource: ResourceFile,
  handle: FileHandle,
  signal: AbortSignal,
  progress: (received: number) => void,
) => {
  let received = (await handle.stat()).size;
  if (received > resource.bytes) {
    await handle.truncate(0);
    received = 0;
  }
  progress(received);
  if (received === resource.bytes) return;
  const response = await fetchResource(resource.url, signal, policy, received);
  const resume = response.status === 206;
  const expected = "bytes " + received + "-" + (resource.bytes - 1) + "/" + resource.bytes;
  const remaining = resume ? resource.bytes - received : resource.bytes;
  const length = response.headers.get("content-length");
  try {
    if (resume && (!received || response.headers.get("content-range") !== expected))
      throw new ResourceDownloadError("download_range_invalid");
    if (length !== null && Number(length) !== remaining)
      throw new ResourceDownloadError("download_size_invalid");
    if (!response.body) throw new ResourceDownloadError("download_incomplete");
    signal.throwIfAborted();
    if (!resume && received) {
      await handle.truncate(0);
      received = 0;
      progress(received);
    }
  } catch (error) {
    await response.body?.cancel().catch(() => {});
    throw error;
  }
  await readResourceBody(response, signal, async (chunk) => {
    if (received + chunk.length > resource.bytes)
      throw new ResourceDownloadError("download_size_invalid");
    await handle.writeFile(chunk);
    received += chunk.length;
    progress(received);
  });
  if (received !== resource.bytes) throw new ResourceDownloadError("download_incomplete");
};

export const createFileDownloader =
  (policy: DownloadPolicy) =>
  async (
    resource: ResourceFile,
    destination: string,
    signal: AbortSignal,
    progress: (received: number) => void,
  ): Promise<void> => {
    signal.throwIfAborted();
    const partial = destination + ".partial";
    const existing = await lstat(partial).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (existing && !existing.isFile()) throw new ResourceDownloadError("resource_path_invalid");
    const handle = await open(
      partial,
      constants.O_APPEND | constants.O_CREAT | constants.O_RDWR | (constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    try {
      // Read the actual on-disk offset on each attempt, including after a short or interrupted stream.
      await retryDownload(signal, policy, (active, refresh) =>
        transfer(policy, resource, handle, active, (received) => {
          refresh();
          progress(received);
        }),
      );
      await handle.sync();
    } finally {
      await handle.close();
    }
    if ((await hashFile(partial, signal)) !== resource.sha256) {
      await unlink(partial);
      throw new ResourceDownloadError("resource_integrity_failed");
    }
    signal.throwIfAborted();
    await rename(partial, destination);
  };

export const downloadResource = createFileDownloader(releaseDownloads);

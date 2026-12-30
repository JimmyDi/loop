import { ResourceDownloadError } from "./download-error";
import type { DownloadPolicy } from "./download-policy";
import { fetchResource, readResourceBody, retryDownload } from "./download-request";

export const parseManifest = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new ResourceDownloadError("invalid_manifest");
  }
};

export const downloadManifest = (
  url: string,
  policy: DownloadPolicy & { maxBytes: number },
  signal?: AbortSignal,
) =>
  retryDownload(signal, policy, async (active) => {
    const response = await fetchResource(url, active, policy);
    const length = response.headers.get("content-length");
    if (response.status !== 200 || (length !== null && Number(length) > policy.maxBytes)) {
      await response.body?.cancel().catch(() => {});
      throw new ResourceDownloadError("invalid_manifest");
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    await readResourceBody(response, active, (chunk) => {
      size += chunk.length;
      if (size > policy.maxBytes) throw new ResourceDownloadError("invalid_manifest");
      chunks.push(chunk);
    });
    if (length !== null && size !== Number(length))
      throw new ResourceDownloadError("download_incomplete");
    return parseManifest(Buffer.concat(chunks).toString("utf8"));
  });

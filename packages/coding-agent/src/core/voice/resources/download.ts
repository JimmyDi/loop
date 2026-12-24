import { createFileDownloader } from "../../resources/download";
import { resourceErrorCode } from "../../resources/download-error";
import { releaseDownloads } from "../../resources/download-policy";

export { hashFile, matchesResource } from "../../resources/file-integrity";

// Preparing pinned source files also requires the model host and raw license files.
export const downloadResource = createFileDownloader({
  ...releaseDownloads,
  redirectsByOrigin: {
    ...releaseDownloads.redirectsByOrigin,
    "https://raw.githubusercontent.com": [],
    "https://huggingface.co": [
      "https://cdn-lfs.huggingface.co",
      "https://cdn-lfs-us-1.hf.co",
      "https://us.aws.cdn.hf.co",
      "https://cas-bridge.xethub.hf.co",
    ],
  },
});

export const voiceResourceError = (
  error: unknown,
  source: "asset" | "manifest" = "asset",
): string => {
  const code = resourceErrorCode(error);
  if (code === "assets_unavailable")
    return source === "manifest" ? "voice_release_unavailable" : "voice_resource_asset_unavailable";
  if (code === "invalid_manifest") return "voice_release_manifest_invalid";
  if (code) return "voice_" + code;
  return error instanceof Error && /^voice_[a-z_]+$/.test(error.message)
    ? error.message
    : "voice_resource_operation_failed";
};

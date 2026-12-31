import { downloadManifest } from "../../resources/download-manifest";
import { releaseDownloads } from "../../resources/download-policy";
import { voiceResourceError } from "./download";
import { validateReleaseManifest } from "./release-manifest";
import type { VoiceReleaseManifest } from "./release-manifest-types";
import { voiceReleaseBase, VOICE_RELEASE_VERSION } from "./release-version";

const manifestPolicy = {
  ...releaseDownloads,
  maxBytes: 1024 * 1024,
  timeoutMs: 15_000,
};

export const loadReleaseManifest = async (signal?: AbortSignal): Promise<VoiceReleaseManifest> => {
  try {
    const manifest = await downloadManifest(
      voiceReleaseBase() + "manifest.json",
      manifestPolicy,
      signal,
    );
    return validateReleaseManifest(manifest, VOICE_RELEASE_VERSION);
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(voiceResourceError(error, "manifest"), { cause: error });
  }
};

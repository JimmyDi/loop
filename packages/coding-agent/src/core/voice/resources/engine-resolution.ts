import { join } from "node:path";
import { aborted } from "node:util";

import { publishedVoiceEngines, voicePlatform } from "./catalog";
import { voiceResourceError } from "./download";
import { validateEngineManifest, engineComponent } from "./engine-manifest";
import { readJson } from "./json-storage";
import { loadReleaseManifest } from "./load-release-manifest";
import type { VoiceEngineSelection, VoiceResourceOperationState } from "./resource-types";

export const resolveVoiceEngine = async (
  directory: string,
  state: VoiceResourceOperationState,
  signal?: AbortSignal,
  onDiscoveryFailure?: (error: unknown) => void,
): Promise<VoiceEngineSelection | undefined> => {
  signal?.throwIfAborted();
  const manifest = await readJson(join(directory, "local-engine.json"));
  if (manifest) {
    try {
      const value = validateEngineManifest(manifest);
      return { component: engineComponent(value), executable: value.executable };
    } catch {
      state.error = "voice_engine_manifest_invalid";
    }
  }
  signal?.throwIfAborted();
  const platform = voicePlatform();
  const pending = state.releaseLoading;
  const polling = !signal && (state.phase === "installing" || state.phase === "updating");
  if (
    platform &&
    !publishedVoiceEngines[platform] &&
    !pending &&
    !polling &&
    ((!state.release && signal) || Date.now() - (state.releaseCheckedAt ?? 0) > 60_000)
  ) {
    state.releaseCheckedAt = Date.now();
    state.releaseLoading = loadReleaseManifest(signal)
      .then((release) => {
        state.release = release;
        if (state.phase === "idle") state.error = undefined;
      })
      .catch((error) => {
        if (signal?.aborted) {
          state.releaseCheckedAt = undefined;
          return;
        }
        // Discovery must not hide an existing release or prevent offline use.
        if (state.release || state.phase === "paused") return;
        onDiscoveryFailure?.(error);
        const code = voiceResourceError(error);
        if (code !== "voice_release_unavailable") state.error = code;
        else if (state.phase === "idle") state.error = undefined;
      })
      .finally(() => {
        state.releaseLoading = undefined;
      });
  }
  // A paused install can leave a status check's shared discovery running.
  if (pending && signal) await Promise.race([pending, aborted(signal, pending)]);
  else if (!polling && (signal || !state.release)) await state.releaseLoading;
  signal?.throwIfAborted();
  const component =
    platform && (state.release?.engines[platform] ?? publishedVoiceEngines[platform]);
  return component
    ? { component, executable: platform === "win32-x64" ? "loop-voice.exe" : "loop-voice" }
    : undefined;
};

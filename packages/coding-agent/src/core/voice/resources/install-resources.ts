import { join } from "node:path";

import { withResourceTimeout } from "../../resources/download-timeout";
import { seedVoiceRuntime } from "./runtime-install";
import { validActivation } from "./activation";
import {
  publishedVoiceModels,
  VOICE_RESOURCE_VERSION,
  sourceVoiceModels,
  voicePlatform,
} from "./catalog";
import { resolveVoiceEngine } from "./engine-resolution";
import { TransferMonitor } from "./transfer-monitor";
import { installVoicePackage } from "./install-package";
import { atomicJson, readJson } from "./json-storage";
import { probeVoiceEngine } from "./probe";
import type { VoiceResourceOperationState, VoiceResourceInstallOptions } from "./resource-types";

export const installVoiceResources = async (
  directory: string,
  state: VoiceResourceOperationState,
  options: VoiceResourceInstallOptions,
  signal?: AbortSignal,
): Promise<void> =>
  withResourceTimeout(signal, async (active, refresh) => {
    const setup = options.diagnostics?.start({ module: "voice" });
    try {
      let discoveryFailure: unknown;
      const resolve = () =>
        resolveVoiceEngine(directory, state, active, (error) => {
          discoveryFailure = error;
        });
      const engine = setup
        ? await new TransferMonitor(setup, {
            component: "manifest",
            received: 0,
            total: 0,
            retries: 0,
          }).run(resolve)
        : await resolve();
      if (!voicePlatform()) throw new Error("voice_platform_unsupported");
      if (!engine)
        throw new Error(state.error ?? "voice_engine_unavailable", { cause: discoveryFailure });
      active.throwIfAborted();
      const previous = await readJson(join(directory, "active.json"));
      if (validActivation(previous) && !previous.engine.component.runtimeArchive) {
        // A damaged or partially removed older installation must remain repairable.
        await seedVoiceRuntime(directory, previous.engine.component, active).catch(() => {});
      }
      const tts = options.tts === true || (validActivation(previous) && previous.tts);
      state.packages ??= {};
      setup?.enter("download");
      const parentTraceId = setup?.summary()?.traceId;
      const results = await Promise.allSettled(
        [engine.component, ...sourceVoiceModels.filter((item) => item.kind !== "tts" || tts)].map(
          (component) =>
            installVoicePackage(
              directory,
              component,
              state.release?.models[component.id] ?? publishedVoiceModels[component.id],
              state,
              active,
              refresh,
              options.diagnostics,
              parentTraceId,
            ),
        ),
      );
      active.throwIfAborted();
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
      setup?.enter("activation");
      await probeVoiceEngine(directory, engine.component, engine.executable, active);
      active.throwIfAborted();
      await atomicJson(
        join(directory, "active.json"),
        {
          version: 1,
          catalog: VOICE_RESOURCE_VERSION,
          engine,
          models: sourceVoiceModels.filter((item) => item.kind !== "tts" || tts),
          tts,
        },
        active,
      );
      setup?.finish();
    } catch (error) {
      setup?.fail(active.reason ?? error);
      throw error;
    }
  });

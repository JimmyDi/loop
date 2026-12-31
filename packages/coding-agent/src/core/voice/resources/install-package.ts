import type { DiagnosticStore } from "../../diagnostics/store";
import type { Transfer } from "../../diagnostics/record";
import { TransferMonitor } from "./transfer-monitor";
import { runtimeDownloadBytes, seedVoiceRuntime } from "./runtime-install";
import { componentPresent } from "./component-integrity";
import { voiceResourceError } from "./download";
import { installComponent } from "./install";
import type { VoiceComponent, VoiceResourceOperationState } from "./resource-types";

export const installVoicePackage = async (
  directory: string,
  component: VoiceComponent,
  published: VoiceComponent | undefined,
  state: VoiceResourceOperationState,
  signal: AbortSignal,
  refresh?: () => void,
  diagnostics?: DiagnosticStore,
  parentTraceId?: string,
): Promise<void> => {
  const selected = published ?? component;
  const total = selected.archive
    ? selected.archive.bytes + (await runtimeDownloadBytes(directory, selected))
    : selected.files.reduce((sum, file) => sum + file.bytes, 0);
  const trace = diagnostics?.start({ module: "voice", parentTraceId });
  const stats: Transfer = {
    component: component.kind,
    version: component.version,
    total,
    received: 0,
    retries: 0,
  };
  trace?.skip("activation");
  trace?.transfer(stats);
  trace?.enter("download");
  const monitor = trace ? new TransferMonitor(trace, stats) : undefined;
  const previous = state.packages?.[component.id];
  const operation = {
    phase: "installing" as const,
    received: previous?.total === total ? Math.min(total, Math.max(0, previous.received)) : 0,
    total,
  };
  const progress = (received: number, actual = operation.total, final = false) => {
    refresh?.();
    operation.total = actual;
    operation.received = received;
    monitor?.progress(received, actual, final);
    const packages = Object.values(state.packages!);
    state.download = {
      received: packages.reduce((sum, item) => sum + item.received, 0),
      total: packages.reduce((sum, item) => sum + item.total, 0),
    };
  };
  try {
    signal.throwIfAborted();
    const installed = await componentPresent(directory, component, true);
    if (!installed) {
      state.packages![component.id] = operation;
      if (
        component.kind === "engine" &&
        !component.archive &&
        component.files.some((file) => !file.url)
      )
        throw new Error("voice_engine_integrity_failed");
      if (component.kind !== "engine" && !published)
        throw new Error("voice_resource_asset_unavailable");
      const install = () => installComponent(directory, selected, signal, progress);
      if (monitor) await monitor.run(install);
      else await install();
    }
    signal.throwIfAborted();
    if (installed || !component.runtimeArchive)
      await seedVoiceRuntime(directory, component, signal);
    state.packages![component.id] = operation;
    progress(operation.total, operation.total, true);
    state.packages![component.id] = { ...operation, phase: "completed" };
    trace?.finish();
  } catch (error) {
    monitor?.failed();
    trace?.fail(signal.reason ?? error);
    const code = voiceResourceError(signal.reason ?? error);
    const cancelled = signal.aborted && code !== "voice_download_timeout";
    state.packages![component.id] = {
      ...operation,
      phase: cancelled ? "cancelled" : "error",
      error: cancelled ? undefined : code,
    };
    throw error;
  }
};

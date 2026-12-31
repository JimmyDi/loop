import { beforeEach, expect, test, vi } from "vitest";

import { componentPresent } from "./component-integrity";
import { installComponent } from "./install";
import { installVoicePackage } from "./install-package";
import type { VoiceComponent, VoiceResourceOperationState } from "./resource-types";

vi.mock("./component-integrity", () => ({ componentPresent: vi.fn(async () => false) }));
vi.mock("./install", () => ({ installComponent: vi.fn() }));

const component: VoiceComponent = {
  id: "asr",
  name: "Recognition",
  kind: "asr",
  version: "1",
  license: "MIT",
  files: [{ path: "model", url: "https://example.com/model", bytes: 100, sha256: "0".repeat(64) }],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(componentPresent).mockResolvedValue(false);
});

test("aggregates concurrent byte progress and marks completion after installation finishes", async () => {
  const state: VoiceResourceOperationState = {
    phase: "installing",
    packages: { engine: { phase: "installing", received: 10, total: 20 } },
  };
  vi.mocked(installComponent).mockImplementation(async (_root, _component, _signal, progress) => {
    progress(50, 100);
    expect(state.download).toEqual({ received: 60, total: 120 });
    expect(state.packages?.asr?.phase).toBe("installing");
  });
  await installVoicePackage("voice", component, component, state, new AbortController().signal);
  expect(state.packages?.asr).toEqual({ phase: "completed", received: 100, total: 100 });
  expect(state.download).toEqual({ received: 110, total: 120 });
});

test("retry skips an already verified package", async () => {
  vi.mocked(componentPresent).mockResolvedValue(true);
  const state: VoiceResourceOperationState = { phase: "installing", packages: {} };
  await installVoicePackage("voice", component, component, state, new AbortController().signal);
  expect(installComponent).not.toHaveBeenCalled();
  expect(state.packages?.asr?.phase).toBe("completed");
});

test("failure and cancellation have separate per-package states", async () => {
  const state: VoiceResourceOperationState = { phase: "installing", packages: {} };
  vi.mocked(installComponent).mockRejectedValue(new Error("voice_resource_integrity_failed"));
  await expect(
    installVoicePackage("voice", component, component, state, new AbortController().signal),
  ).rejects.toThrow("voice_resource_integrity_failed");
  expect(state.packages?.asr).toMatchObject({
    phase: "error",
    error: "voice_resource_integrity_failed",
  });
  await expect(
    installVoicePackage("voice", component, component, state, AbortSignal.abort()),
  ).rejects.toThrow();
  expect(state.packages?.asr?.phase).toBe("cancelled");
});

test("resume does not mark a completed package loading during integrity verification", async () => {
  let finish: ((installed: boolean) => void) | undefined;
  vi.mocked(componentPresent).mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
  );
  const state: VoiceResourceOperationState = { phase: "installing", packages: {} };
  const installing = installVoicePackage(
    "voice",
    component,
    component,
    state,
    new AbortController().signal,
  );
  expect(state.packages?.asr).toBeUndefined();
  finish!(true);
  await installing;
  expect(state.packages?.asr?.phase).toBe("completed");
  expect(installComponent).not.toHaveBeenCalled();
});

test("resume retains the previous byte count before new download data arrives", async () => {
  const state: VoiceResourceOperationState = {
    phase: "installing",
    packages: { asr: { phase: "cancelled", received: 45, total: 100 } },
  };
  vi.mocked(installComponent).mockImplementation(async () => {
    expect(state.packages?.asr).toMatchObject({ phase: "installing", received: 45, total: 100 });
  });
  await installVoicePackage("voice", component, component, state, new AbortController().signal);
});

test("records failed transfers and retry causes without URLs or exception text", async () => {
  const { DiagnosticStore } = await import("../../diagnostics/store");
  const { retryDownload } = await import("../../resources/download-request");
  const { releaseDownloads } = await import("../../resources/download-policy");
  const { ResourceDownloadError } = await import("../../resources/download-error");
  const store = new DiagnosticStore();
  vi.mocked(installComponent).mockImplementationOnce(async (_, __, signal, progress) => {
    progress(19, 100);
    await retryDownload(signal, { ...releaseDownloads, retryDelaysMs: [0] }, async () => {
      throw new ResourceDownloadError("download_failed", 503);
    });
  });
  await expect(
    installVoicePackage(
      "voice",
      component,
      component,
      { phase: "installing", packages: {} },
      new AbortController().signal,
      undefined,
      store,
    ),
  ).rejects.toThrow("download_failed");
  expect(store.list()[0]).toMatchObject({
    module: "voice",
    stage: "download",
    result: "failed",
    transfer: { component: "asr", received: 19, total: 100, retries: 1, httpStatus: 503 },
  });
  expect(JSON.stringify(store.list())).not.toContain("example.com");
});

test("links child failures and measures progress, retry wait and idle time", async () => {
  const { DiagnosticStore } = await import("../../diagnostics/store");
  const { transferEvents } = await import("../../resources/download-timing");
  const store = new DiagnosticStore();
  const parent = crypto.randomUUID();
  vi.useFakeTimers();
  vi.mocked(installComponent).mockImplementationOnce(async (_dir, _resource, _signal, progress) => {
    progress(0, 100);
    vi.advanceTimersByTime(1000);
    progress(20, 100);
    transferEvents.getStore()?.({
      kind: "retry",
      delayMs: 500,
      reason: "download_failed",
      status: 503,
    });
    vi.advanceTimersByTime(4000);
    throw new Error("voice_engine_integrity_failed");
  });
  try {
    await expect(
      installVoicePackage(
        "voice",
        component,
        component,
        { phase: "installing", packages: {} },
        new AbortController().signal,
        undefined,
        store,
        parent,
      ),
    ).rejects.toThrow();
    const row = store.list()[0]!;
    expect(row.parentTraceId).toBe(parent);
    expect(row.transfer).toMatchObject({ bytesPerSecond: 4, stalledMs: 4000, retries: 1 });
    expect(row.transfer?.timeline).toContainEqual(
      expect.objectContaining({ kind: "retry", delayMs: 500, status: 503, received: 20 }),
    );
  } finally {
    vi.useRealTimers();
  }
});

test("a short download reports all bytes in the final memory snapshot", async () => {
  const { DiagnosticStore } = await import("../../diagnostics/store");
  const store = new DiagnosticStore();
  vi.mocked(installComponent).mockImplementationOnce(async (_, __, ___, progress) => {
    progress(0, 100);
    progress(100, 100);
  });
  await installVoicePackage(
    "voice",
    component,
    component,
    { phase: "installing", packages: {} },
    new AbortController().signal,
    undefined,
    store,
  );
  expect(store.list()[0]).toMatchObject({
    result: "success",
    transfer: { received: 100, total: 100 },
  });
});

import { expect, test, vi } from "vitest";

import { api, ApiError, createApiClient, remoteApi, timedCommand } from "./api";

test("HTTP errors preserve status and machine-readable code", async () => {
  const original = globalThis.fetch;

  try {
    globalThis.fetch = (async () =>
      Response.json(
        { code: "session_busy", message: "Busy" },
        { status: 409 },
      )) as unknown as typeof fetch;
    const error = await api("/sessions").catch((error) => error);

    expect(error).toBeInstanceOf(ApiError);

    if (!(error instanceof ApiError)) throw new Error("Expected API error");

    expect(error.code).toBe("session_busy");
    expect(error.status).toBe(409);
  } finally {
    globalThis.fetch = original;
  }
});

test("stalled prompt requests time out and abort without claiming rejection", async () => {
  const original = globalThis.fetch;
  let signal: AbortSignal | undefined;
  vi.useFakeTimers();
  globalThis.fetch = (async (_url, init) => {
    signal = init?.signal ?? undefined;
    return new Promise<Response>(() => {});
  }) as typeof fetch;
  try {
    const pending = timedCommand("/sessions/example/prompt", {}).catch((error) => error);
    await vi.advanceTimersByTimeAsync(30_000);
    const error = await pending;
    expect(error).not.toBeInstanceOf(ApiError);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("timed out");
    expect(signal?.aborted).toBe(true);
  } finally {
    globalThis.fetch = original;
    vi.useRealTimers();
  }
});

test.each([
  ["POST", "/remote-access"],
  ["POST", "/remote-access/pairing"],
  ["POST", "/remote-access/pairing/pending"],
  ["DELETE", "/remote-access/devices/device"],
  ["POST", "/remote-pairing"],
])("%s %s aborts a stalled write without replaying it", async (method, path) => {
  vi.useFakeTimers();
  const fetcher = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetcher);
  try {
    const failed = vi.fn();
    void remoteApi.request(path, { method }).catch(failed);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(failed).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

test("write timeouts follow the client policy independently of the resource name", async () => {
  const client = createApiClient({ writeTimeoutMs: 125 });
  const fetcher = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(() => {}));
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetcher);
  try {
    const path = "/example/operations?revision=2";
    const failed = vi.fn();
    void client.command(path, { value: true }, "PATCH").catch(failed);
    await vi.advanceTimersByTimeAsync(124);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(failed).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

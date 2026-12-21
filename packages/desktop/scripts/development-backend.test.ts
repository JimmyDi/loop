import { fork } from "node:child_process";
import { EventEmitter } from "node:events";
import { expect, test, vi } from "vitest";

import { startBackend } from "./development-backend";
import { buildNative, publishNative } from "./development-native";
import { watchDevelopment } from "./development-watch";

vi.mock("node:child_process", () => ({ fork: vi.fn() }));
vi.mock("./development-native", () => ({ buildNative: vi.fn(), publishNative: vi.fn() }));
vi.mock("./development-watch", () => ({ watchDevelopment: vi.fn(() => () => {}) }));

test("a late prepare after a restart timeout resumes the current worker without quitting", async () => {
  vi.useFakeTimers();
  vi.stubEnv("LOOP_DESKTOP_DEV_BUILD", "staging");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const send = vi.fn();
  const worker = Object.assign(new EventEmitter(), {
    send: vi.fn(({ id, action }) => {
      if (action === "prepare") return;
      const value = action === "status" ? { tasks: 0, requests: 0, saving: false } : undefined;
      worker.emit("message", { id, ok: true, value });
    }),
    exitCode: null as number | null,
    signalCode: null,
  });
  vi.mocked(fork).mockReturnValue(worker as unknown as ReturnType<typeof fork>);
  const started = startBackend(send, vi.fn());
  worker.emit("message", { event: "ready", url: "http://localhost" });
  const backend = await started;
  try {
    const [changed] = vi.mocked(watchDevelopment).mock.calls[0]!;
    changed("native");
    await vi.advanceTimersByTimeAsync(1000);
    expect(buildNative).toHaveBeenCalledOnce();
    expect(backend.nativeAction("now", 1, 0)).toBe(true);
    await vi.advanceTimersByTimeAsync(60_100);
    expect(backend.state()).toMatchObject({
      phase: "failed",
      message: "Backend command timed out",
    });
    const [prepare] = worker.send.mock.calls.at(-1)!;
    expect(prepare.action).toBe("prepare");
    worker.emit("message", { id: prepare.id, ok: true, value: true });
    expect(worker.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "resume" }),
      expect.any(Function),
    );
    expect(publishNative).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  } finally {
    worker.exitCode = 0;
    worker.emit("exit");
    await backend.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});

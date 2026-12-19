import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { developmentUpdates } from "./development-updates";

const setup = () => {
  const activity = { tasks: 0, saving: false, requests: 0 };
  const services = {
    status: vi.fn(async () => activity),
    prepare: vi.fn(async (_stop: boolean) => true),
    resume: vi.fn(async () => {}),
    build: vi.fn(async (_signal: AbortSignal) => {}),
    restart: vi.fn(async () => {}),
    replace: vi.fn(async () => {}),
  };
  const updates = developmentUpdates(services);
  return { activity, updates, ...services };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("coalesces saves and waits for tasks, saves and active requests", async () => {
  const { updates, activity, restart, prepare } = setup();
  activity.tasks = 2;
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(150);
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(200);
  expect(updates.state()).toMatchObject({ phase: "waiting", tasks: 2 });
  activity.tasks = 0;
  activity.saving = true;
  await vi.advanceTimersByTimeAsync(750);
  activity.saving = false;
  activity.requests = 1;
  await vi.advanceTimersByTimeAsync(750);
  expect(prepare).not.toHaveBeenCalled();
  activity.requests = 0;
  prepare.mockResolvedValueOnce(false);
  await vi.advanceTimersByTimeAsync(750);
  expect(restart).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(prepare).toHaveBeenLastCalledWith(false, 0);
  expect(restart).toHaveBeenCalledOnce();
  expect(updates.state().phase).toBe("disabled");
});

test("only planned backend switches hold reads and release them on readiness or timeout", async () => {
  const { updates, restart } = setup();
  for (const duration of [500, 10_000]) {
    const ready = Promise.withResolvers<void>();
    restart.mockImplementationOnce(() => ready.promise);
    updates.changed("backend");
    expect(updates.pendingReads()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    const released = vi.fn();
    void updates.pendingReads()!.then(released);
    await vi.advanceTimersByTimeAsync(duration);
    expect(released).toHaveBeenCalledTimes(duration === 10_000 ? 1 : 0);
    ready.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(released).toHaveBeenCalledOnce();
    expect(updates.pendingReads()).toBeUndefined();
  }
});

test("builds while busy and replaces only once for mixed edits", async () => {
  const { updates, activity, build, replace, restart } = setup();
  activity.tasks = 1;
  const first = Promise.withResolvers<void>();
  build.mockImplementationOnce(() => first.promise);
  updates.changed("backend");
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(200);
  expect(updates.state().phase).toBe("building");
  updates.changed("native");
  first.resolve();
  await vi.advanceTimersByTimeAsync(200);
  expect(build).toHaveBeenCalledTimes(2);
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(200);
  expect(replace).not.toHaveBeenCalled();
  activity.tasks = 0;
  await vi.advanceTimersByTimeAsync(1000);
  expect(build).toHaveBeenCalledTimes(2);
  expect(replace).toHaveBeenCalledOnce();
  expect(restart).not.toHaveBeenCalled();
});

test("a failed build leaves the current app available until corrected", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { updates, build, prepare, replace } = setup();
  build.mockRejectedValueOnce(new Error("check failed"));
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(2000);
  expect(updates.state()).toMatchObject({ phase: "failed", message: "check failed" });
  expect(prepare).not.toHaveBeenCalled();
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(200);
  expect(replace).toHaveBeenCalledOnce();
});

test("requires an explicit stop and rechecks task count before stopping", async () => {
  const { updates, activity, prepare, restart } = setup();
  activity.tasks = 1;
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(200);
  updates.updateNow();
  activity.tasks = 2;
  await vi.advanceTimersByTimeAsync(1);
  expect(prepare).not.toHaveBeenCalled();
  updates.updateNow();
  await vi.advanceTimersByTimeAsync(1);
  expect(prepare).toHaveBeenCalledExactlyOnceWith(true, 2);
  expect(restart).toHaveBeenCalledOnce();
});

test("an edit during preparation releases the lock and supersedes the pending restart", async () => {
  const { updates, prepare, resume, restart, replace } = setup();
  prepare.mockImplementationOnce(async () => {
    updates.changed("native");
    return true;
  });
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(400);
  expect(resume).toHaveBeenCalledOnce();
  expect(restart).not.toHaveBeenCalled();
  expect(replace).toHaveBeenCalledOnce();
});

test("closing cancels the pending build without requesting relaunch", async () => {
  const { updates, build, replace } = setup();
  build.mockImplementation(
    (signal) => new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve())),
  );
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(200);
  await updates.close();
  expect(replace).not.toHaveBeenCalled();
});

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

test("coalesces native builds and still applies backend edits independently", async () => {
  const { updates, activity, build, replace, restart } = setup();
  activity.tasks = 1;
  const first = Promise.withResolvers<void>();
  build.mockImplementationOnce(() => first.promise);
  updates.changed("backend");
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(200);
  expect(updates.state()).toMatchObject({ phase: "waiting", tasks: 1 });
  expect(build).toHaveBeenCalledOnce();
  updates.changed("native");
  first.resolve();
  await vi.advanceTimersByTimeAsync(200);
  expect(build).toHaveBeenCalledTimes(2);
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(200);
  expect(replace).not.toHaveBeenCalled();
  expect(updates.state().phase).toBe("ready");
  activity.tasks = 0;
  await vi.advanceTimersByTimeAsync(1000);
  expect(build).toHaveBeenCalledTimes(2);
  expect(restart).toHaveBeenCalledOnce();
  expect(replace).not.toHaveBeenCalled();
  expect(updates.state().phase).toBe("ready");
});

test("a long Cargo build does not delay an idle backend update", async () => {
  const { updates, build, restart, replace } = setup();
  const cargo = Promise.withResolvers<void>();
  build.mockImplementationOnce(() => cargo.promise);
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(200);
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(1000);
  expect(restart).toHaveBeenCalledOnce();
  expect(updates.state().phase).toBe("building");
  cargo.resolve();
  await vi.advanceTimersByTimeAsync(1000);
  expect(updates.state()).toMatchObject({ phase: "ready", revision: 1 });
  expect(build).toHaveBeenCalledOnce();
  expect(restart).toHaveBeenCalledOnce();
  expect(replace).not.toHaveBeenCalled();
});

test("a dismissed build stays selectable while the backend waits for tasks", async () => {
  const { updates, activity, restart, replace } = setup();
  activity.tasks = 1;
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(250);
  expect(updates.nativeAction("dismiss", 1, 1)).toBe(true);
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(250);
  expect(updates.state()).toMatchObject({
    phase: "ready",
    backendRevision: 2,
    dismissed: true,
    revision: 1,
  });
  expect(updates.updateNow(1, 1)).toBe(false);
  expect(updates.nativeAction("idle", 1, 1)).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(replace).not.toHaveBeenCalled();
  activity.tasks = 0;
  await vi.advanceTimersByTimeAsync(1000);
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
  await vi.advanceTimersByTimeAsync(250);
  expect(replace).not.toHaveBeenCalled();
  expect(updates.state().phase).toBe("ready");
});

test("requires an explicit stop and rechecks task count before stopping", async () => {
  const { updates, activity, prepare, restart } = setup();
  activity.tasks = 1;
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(200);
  expect(updates.updateNow(1, 1)).toBe(true);
  activity.tasks = 2;
  await vi.advanceTimersByTimeAsync(1);
  expect(prepare).not.toHaveBeenCalled();
  expect(updates.updateNow(1, 1)).toBe(false);
  expect(updates.updateNow(1, 2)).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(prepare).toHaveBeenCalledExactlyOnceWith(true, 2);
  expect(restart).toHaveBeenCalledOnce();
});

test("a backend confirmation is tied to the saved backend revision", async () => {
  const { updates, activity, prepare, restart } = setup();
  activity.tasks = 1;
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(200);
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(250);
  expect(updates.nativeAction("dismiss", 2, 1)).toBe(true);
  expect(updates.state()).toMatchObject({ revision: 2, backendRevision: 1 });
  updates.changed("backend");
  expect(updates.updateNow(1, 1)).toBe(false);
  await vi.advanceTimersByTimeAsync(250);
  expect(updates.updateNow(1, 1)).toBe(false);
  expect(updates.updateNow(3, 1)).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(prepare).toHaveBeenCalledExactlyOnceWith(true, 1);
  expect(restart).toHaveBeenCalledOnce();
});

test("an edit during preparation releases the lock and supersedes the pending restart", async () => {
  const { updates, prepare, resume, restart, replace } = setup();
  prepare.mockImplementationOnce(async () => {
    updates.changed("native");
    return true;
  });
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(450);
  expect(resume).toHaveBeenCalledOnce();
  expect(restart).toHaveBeenCalledOnce();
  expect(replace).not.toHaveBeenCalled();
  expect(updates.state().phase).toBe("ready");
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

test("native builds remain staged until requested, even after dismissing and switching chats", async () => {
  const { updates, prepare, replace, build } = setup();
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(5000);
  expect(updates.state()).toMatchObject({ phase: "ready", tasks: 0, revision: 1 });
  expect(updates.nativeAction("dismiss", 1, 0)).toBe(true);
  await vi.advanceTimersByTimeAsync(3000);
  expect(updates.state().dismissed).toBe(true);
  expect(prepare).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
  expect(updates.nativeAction("now", 1, 0)).toBe(true);
  await vi.advanceTimersByTimeAsync(10);
  expect(prepare).toHaveBeenCalledExactlyOnceWith(false, 0);
  expect(build).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledOnce();
});

test("only an explicit idle restart upgrades after running tasks, saves and requests finish", async () => {
  const { updates, activity, prepare, replace } = setup();
  activity.tasks = 2;
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(250);
  expect(updates.nativeAction("idle", 1, 2)).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(updates.state()).toMatchObject({ phase: "waiting", native: true, tasks: 2 });
  activity.tasks = 0;
  activity.saving = true;
  await vi.advanceTimersByTimeAsync(1000);
  activity.saving = false;
  activity.requests = 1;
  await vi.advanceTimersByTimeAsync(1000);
  expect(prepare).not.toHaveBeenCalled();
  activity.requests = 0;
  await vi.advanceTimersByTimeAsync(1000);
  expect(prepare).toHaveBeenCalledExactlyOnceWith(false, 0);
  expect(replace).toHaveBeenCalledOnce();
});

test("a newer native edit invalidates restart choices and stale task confirmations", async () => {
  const { updates, activity, prepare, replace } = setup();
  activity.tasks = 1;
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(250);
  expect(updates.nativeAction("idle", 1, 1)).toBe(true);
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(250);
  expect(updates.state()).toMatchObject({ phase: "ready", revision: 2, dismissed: false });
  expect(updates.nativeAction("now", 1, 1)).toBe(false);
  expect(updates.nativeAction("now", 2, 2)).toBe(false);
  expect(updates.nativeAction("now", 2, 1)).toBe(true);
  activity.tasks = 3;
  await vi.advanceTimersByTimeAsync(1000);
  expect(prepare).not.toHaveBeenCalled();
  expect(updates.nativeAction("now", 2, 3)).toBe(true);
  await vi.advanceTimersByTimeAsync(10);
  expect(prepare).toHaveBeenCalledExactlyOnceWith(true, 3);
  expect(replace).toHaveBeenCalledOnce();
});

test("a failed native build does not suppress a backend restart or publish the last build", async () => {
  const { updates, build, restart, replace } = setup();
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(250);
  build.mockRejectedValueOnce(new Error("failed"));
  updates.changed("native");
  updates.changed("backend");
  await vi.advanceTimersByTimeAsync(1000);
  expect(restart).toHaveBeenCalledOnce();
  expect(updates.state()).toMatchObject({ phase: "failed", buildFailed: true });
  expect(updates.nativeAction("now", 1, 0)).toBe(false);
  expect(replace).not.toHaveBeenCalled();
});

test("closing a ready build never publishes a relaunch", async () => {
  const { updates, prepare, replace } = setup();
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(250);
  expect(updates.state().phase).toBe("ready");
  await updates.close();
  await vi.advanceTimersByTimeAsync(5000);
  expect(prepare).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

test("an edit during native preparation restores service without applying the newer binary", async () => {
  const { updates, prepare, resume, replace } = setup();
  updates.changed("native");
  await vi.advanceTimersByTimeAsync(250);
  prepare.mockImplementationOnce(async () => {
    updates.changed("native");
    return true;
  });
  expect(updates.nativeAction("now", 1, 0)).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(updates.state()).toMatchObject({ phase: "ready", revision: 2 });
  expect(resume).toHaveBeenCalledOnce();
  expect(replace).not.toHaveBeenCalled();
});

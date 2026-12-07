import { afterEach, expect, test, vi } from "vitest";

import { createBrowserTransport } from "./browser-transport";

const request = { operation: "inspect", sessionId: "synthetic-chat" } as const;
const result = (browserRequestId: string, value: unknown) => ({
  action: "browser_result",
  browserRequestId,
  ok: true,
  value,
});

const setup = () => {
  const sent: { browserRequestId: string }[] = [];
  const transport = createBrowserTransport((message) => {
    sent.push(message as (typeof sent)[number]);
  });
  return { sent, ...transport };
};

afterEach(() => vi.useRealTimers());

test("routes out-of-order replies to their requests", async () => {
  const { sent, execute, receive } = setup();
  const signal = new AbortController().signal;
  const first = execute(request, signal);
  const second = execute(request, signal);
  expect(receive({ action: "other" })).toBe(false);
  expect(receive(result(sent[1]!.browserRequestId, "second"))).toBe(true);
  expect(receive(result(sent[0]!.browserRequestId, "first"))).toBe(true);
  await expect(Promise.all([first, second])).resolves.toEqual(["first", "second"]);
});

test("removes cancelled and timed-out requests and ignores late replies", async () => {
  vi.useFakeTimers();
  const { sent, execute, receive } = setup();
  const controller = new AbortController();
  const cancelled = expect(execute(request, controller.signal)).rejects.toThrow("cancelled");
  controller.abort(new Error("cancelled"));
  await cancelled;

  const timedOut = expect(
    execute({ ...request, timeoutMs: 50 }, new AbortController().signal),
  ).rejects.toThrow("Desktop browser did not respond");
  await vi.advanceTimersByTimeAsync(50);
  await timedOut;

  const next = execute(request, new AbortController().signal);
  receive(result(sent[0]!.browserRequestId, "stale"));
  receive(result(sent[1]!.browserRequestId, "stale"));
  receive(result(sent[2]!.browserRequestId, "current"));
  await expect(next).resolves.toBe("current");
  expect(vi.getTimerCount()).toBe(0);
});

test("preserves asynchronous IPC send failures", async () => {
  vi.useFakeTimers();
  const error = new Error("desktop disconnected");
  const { execute } = createBrowserTransport(async () => {
    throw error;
  });
  await expect(execute(request, new AbortController().signal)).rejects.toBe(error);
  expect(vi.getTimerCount()).toBe(0);
});

test("reports an IPC send rejection with no reason as a failure", async () => {
  vi.useFakeTimers();
  const { execute } = createBrowserTransport(() => Promise.reject());
  await expect(execute(request, new AbortController().signal)).rejects.toThrow(
    "Desktop browser request could not be sent",
  );
  expect(vi.getTimerCount()).toBe(0);
});

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { McpToolResultError } from "./connection-errors";
import { McpRecovery } from "./mcp-recovery";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const setup = () => {
  const notify = vi.fn();
  const recovery = new McpRecovery(notify);
  const signal = new AbortController().signal;
  const id = recovery.unknown("send", "fingerprint");
  return { notify, recovery, signal, id };
};

test("a lost reply permits one check and three retries, never a replay", async () => {
  const { recovery, signal, id, notify } = setup();
  const check = vi.fn(async () => {
    throw McpToolResultError.unknown("lost");
  });
  const pending = recovery.automatic(id, signal, check, () => "inconclusive");
  await vi.advanceTimersByTimeAsync(6999);
  expect(check).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  await pending;
  expect(check).toHaveBeenCalledTimes(4);
  expect(notify).toHaveBeenLastCalledWith({ id, phase: "paused", attempt: 4, maxChecks: 4 });
  expect(() => recovery.guard("fingerprint")).toThrow("Duplicate MCP operation");
  await expect(recovery.verify(id, signal, check)).rejects.toThrow("paused");
  expect(check).toHaveBeenCalledTimes(4);
});

test("only authoritative non-execution unlocks a new explicit dispatch", async () => {
  for (const verdict of ["confirmed", "not_applied"] as const) {
    const { recovery, signal, id, notify } = setup();
    const check = vi.fn(async () => [{ type: "text" as const, text: "receipt" }]);
    await recovery.automatic(id, signal, check, () => verdict);
    expect(check).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ phase: verdict }));
    if (verdict === "confirmed") expect(() => recovery.guard("fingerprint")).toThrow();
    else expect(() => recovery.guard("fingerprint")).not.toThrow();
  }
});

test("unchanged successful lookups stop early and changed results share a single budget", async () => {
  for (const unchanged of [true, false]) {
    const { recovery, signal, id, notify } = setup();
    let index = 0;
    const check = vi.fn(async () => [
      { type: "text" as const, text: unchanged ? "pending" : String(index++) },
    ]);
    const done = recovery.automatic(id, signal, check, () => "inconclusive");
    await vi.advanceTimersByTimeAsync(7000);
    await done;
    expect(check).toHaveBeenCalledTimes(unchanged ? 3 : 4);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "paused" }));
    expect(recovery.receipts().join(" ")).toContain(unchanged ? "no progress" : "limit");
  }
});

test("approval denial, permanent failures and cancellation end verification", async () => {
  for (const error of [new Error("permission denied"), new McpToolResultError("invalid")]) {
    const { recovery, signal, id, notify } = setup();
    const check = vi.fn(async () => {
      throw error;
    });
    await recovery.automatic(id, signal, check, () => "inconclusive");
    expect(check).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "paused" }));
  }
  const { recovery, id } = setup();
  const cancel = new AbortController();
  const check = vi.fn(async () => []);
  const done = recovery.automatic(id, cancel.signal, check, () => "inconclusive");
  await vi.advanceTimersByTimeAsync(100);
  cancel.abort();
  await expect(done).rejects.toThrow();
  expect(check).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test("verification deadline includes elapsed time between scripts and in-flight checks", async () => {
  const { recovery, id, signal, notify } = setup();
  await vi.advanceTimersByTimeAsync(59000);
  const check = vi.fn(
    (child: AbortSignal) =>
      new Promise<never>((_, reject) =>
        child.addEventListener("abort", () => reject(child.reason)),
      ),
  );
  const done = recovery.automatic(id, signal, check, () => "confirmed");
  await vi.advanceTimersByTimeAsync(1000);
  await done;
  expect(check).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "paused" }));
  expect(recovery.receipts().join(" ")).toContain("deadline");
  expect(vi.getTimerCount()).toBe(0);
});

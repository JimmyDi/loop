import { afterEach, expect, test, vi } from "vitest";
import { createRequest, RetryableRequestError } from "./gitee-request.ts";

const request = createRequest("example/loop", "synthetic");
const consume = (response: Response) => response.text();

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("identifies metadata timeouts", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  vi.stubGlobal("fetch", async () => {
    throw new DOMException("slow", "TimeoutError");
  });
  await expect(request("/tags/v1.0.0", {}, consume)).rejects.toThrow(/timed out/);
  expect(timeout).toHaveBeenCalledWith(300_000);
});

test.each([
  [422, "validation", "HTTP 422"],
  [403, "forbidden", "access denied"],
  [429, "slow down", "HTTP 429"],
] as const)(
  "classifies HTTP %i without echoing response content",
  async (status, detail, message) => {
    vi.stubGlobal("fetch", async () => new Response(detail + " synthetic", { status }));
    const result = request("/tags/v1.0.0", {}, consume);
    await expect(result).rejects.toThrow(message);
    await expect(result).rejects.not.toThrow("synthetic");
    if (status === 429) await expect(result).rejects.toBeInstanceOf(RetryableRequestError);
    else await expect(result).rejects.not.toBeInstanceOf(RetryableRequestError);
  },
);

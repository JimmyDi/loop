import { afterEach, expect, test, vi } from "vitest";
import { createRequest, RetryableRequestError } from "./gitee-request.ts";

const request = createRequest("example/loop", "synthetic");
const transfer = { name: "sample.dmg", file: new Blob(["abc"]), upload: true };
const consume = (response: Response) => response.text();

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("logs streamed multipart bytes while waiting for confirmation and clears the progress timer", async () => {
  vi.useFakeTimers();
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    const form = await new Request(url, options).formData();
    expect(await (form.get("file") as File).text()).toBe("abc");
    vi.advanceTimersByTime(30_000);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("Upload sample.dmg streamed 3/3 bytes (100.0%)"),
    );
    return new Response("ok", { status: 201 });
  });
  await expect(request("/files", { method: "POST", transfer }, consume)).resolves.toBe("ok");
  expect(timeout).toHaveBeenCalledWith(1_800_000);
  expect(log).toHaveBeenCalledWith(expect.stringContaining("HTTP 201 after 30.0s"));
  expect(JSON.stringify(log.mock.calls)).not.toContain("synthetic");
  const count = log.mock.calls.length;
  vi.advanceTimersByTime(60_000);
  expect(log).toHaveBeenCalledTimes(count);
});

test("separates transfer and metadata budgets and identifies a download timeout", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  vi.stubGlobal("fetch", async () => new Response("ok"));
  await request("/tags/v1.0.0", {}, consume);
  expect(timeout).toHaveBeenCalledWith(300_000);
  const result = request("/download", { transfer: { ...transfer, upload: false } }, async () => {
    throw new DOMException("slow", "TimeoutError");
  });
  await expect(result).rejects.toThrow(/Verify download sample.dmg.*timed out/);
  expect(timeout).toHaveBeenCalledWith(1_800_000);
});

test.each([
  [422, "文件大小超过限制", "size limit"],
  [403, "forbidden", "access denied"],
  [429, "slow down", "HTTP 429"],
] as const)(
  "classifies HTTP %i without echoing response content",
  async (status, detail, message) => {
    vi.stubGlobal("fetch", async () => new Response(detail + " synthetic", { status }));
    const result = request("/files", { method: "POST", transfer }, consume);
    await expect(result).rejects.toThrow(message);
    await expect(result).rejects.not.toThrow("synthetic");
    if (status === 429) await expect(result).rejects.toBeInstanceOf(RetryableRequestError);
    else await expect(result).rejects.not.toBeInstanceOf(RetryableRequestError);
  },
);

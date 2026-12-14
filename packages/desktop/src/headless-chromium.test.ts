import { expect, test, vi } from "vitest";

import type { ChromiumInstance } from "./chromium-guard";
import { createHeadlessChromium } from "./headless-chromium";

const instance = () => {
  const once = vi.fn<(event: string, listener: () => void) => void>();
  const close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const touch = vi.fn();
  return {
    runtime: { browser: { once } as unknown as ChromiumInstance["browser"], close, touch },
    disconnect: () => once.mock.calls[0]![1](),
  };
};

test("shares launches and waits for the old process to stop before starting its replacement", async () => {
  const first = instance();
  const second = instance();
  const launch = vi.fn().mockResolvedValueOnce(first.runtime).mockResolvedValueOnce(second.runtime);
  const disconnected = vi.fn();
  const chromium = createHeadlessChromium(launch, disconnected);
  const starting = chromium.start("first");
  expect(chromium.start("shared")).toBe(starting);
  await expect(starting).resolves.toBe(first.runtime);
  chromium.touch();
  await Promise.resolve();
  expect(first.runtime.touch).toHaveBeenCalledOnce();

  const closing = Promise.withResolvers<void>();
  first.runtime.close.mockReturnValueOnce(closing.promise);
  const stopping = chromium.stop();
  const replacement = chromium.start("replacement");
  await Promise.resolve();
  expect(launch).toHaveBeenCalledExactlyOnceWith("first");
  first.disconnect();
  expect(disconnected).toHaveBeenCalledExactlyOnceWith(first.runtime.browser);
  expect(chromium.current()).toBe(replacement);
  closing.resolve();
  await stopping;
  await expect(replacement).resolves.toBe(second.runtime);
  await chromium.stop();
});

test("allows a retry after launch fails or the current process disconnects", async () => {
  const browser = instance();
  const launch = vi.fn().mockRejectedValueOnce(new Error("launch failed"));
  launch.mockResolvedValue(browser.runtime);
  const chromium = createHeadlessChromium(launch, vi.fn());
  await expect(chromium.start("failed")).rejects.toThrow("launch failed");
  await expect(chromium.start("retry")).resolves.toBe(browser.runtime);
  browser.disconnect();
  expect(chromium.current()).toBeUndefined();
  await expect(chromium.start("restart")).resolves.toBe(browser.runtime);
  expect(launch).toHaveBeenCalledTimes(3);
  await chromium.stop();
});

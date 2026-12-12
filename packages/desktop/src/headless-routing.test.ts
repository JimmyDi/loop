import { expect, test, vi } from "vitest";

import { type BrowserTask, selectWebView, updateWebViewAvailability } from "./headless-routing";

const request = { operation: "list", sessionId: "synthetic-chat" } as const;
const signal = new AbortController().signal;
const allowed = (address: URL) => address.origin !== "https://protected.example.test";

test("keeps explicit Chromium selection synchronous and rejects a later WebView pin", () => {
  const desktop = vi.fn();
  const task: BrowserTask = { settings: { mode: "headless", autoSwitch: true } };
  expect(updateWebViewAvailability(request, task, signal, desktop, allowed)).toBeUndefined();
  expect(selectWebView(task, desktop)).toBeUndefined();
  task.usingHeadless = true;
  expect(() =>
    updateWebViewAvailability({ ...request, requireWebView: true }, task, signal, desktop, allowed),
  ).toThrow("This run already uses Chromium");
  expect(desktop).not.toHaveBeenCalled();
});

test("keeps explicit Sandbox Desktop selection synchronous and rejects a later WebView pin", () => {
  const desktop = vi.fn();
  const task: BrowserTask = { settings: { mode: "sandbox", autoSwitch: true } };
  expect(updateWebViewAvailability(request, task, signal, desktop, allowed)).toBeUndefined();
  expect(selectWebView(task, desktop)).toBeUndefined();
  task.usingSandbox = true;
  expect(() =>
    updateWebViewAvailability({ ...request, requireWebView: true }, task, signal, desktop, allowed),
  ).toThrow("This run already uses Sandbox Desktop");
  expect(task.requireWebView).toBeUndefined();
  expect(desktop).not.toHaveBeenCalled();
});

test("retains the last allowed WebView address while a protected location is active", async () => {
  const desktop = vi.fn().mockResolvedValue({
    reason: "locked",
    address: "https://protected.example.test/",
  });
  const task: BrowserTask = {
    settings: { mode: "webview", autoSwitch: true },
    address: "https://example.test/",
    draft: true,
  };
  await updateWebViewAvailability(request, task, signal, desktop, allowed);
  expect(task).toMatchObject({ reason: "locked", address: "https://example.test/", draft: true });
  expect(selectWebView(task, desktop)).toBeUndefined();
});

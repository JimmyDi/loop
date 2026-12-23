import { afterEach, expect, test, vi } from "vitest";

import { createBrowserProgress } from "./browser-progress";

afterEach(() => {
  vi.useRealTimers();
});

test("an instant load stays visible for 300 ms before filling and fading", () => {
  vi.useFakeTimers();
  const render = vi.fn();
  const indicator = createBrowserProgress(render);
  indicator.start();
  indicator.finish();
  vi.advanceTimersByTime(299);
  expect(render.mock.calls).toEqual([[null]]);
  indicator.finish();
  vi.advanceTimersByTime(1);
  expect(render).toHaveBeenLastCalledWith("complete");
  vi.advanceTimersByTime(300);
  expect(render).toHaveBeenLastCalledWith(undefined);
  indicator.finish();
  expect(vi.getTimerCount()).toBe(0);
});

test("a new navigation interrupts both the minimum display time and the fade", () => {
  vi.useFakeTimers();
  const render = vi.fn();
  const indicator = createBrowserProgress(render);
  indicator.start();
  indicator.finish();
  vi.advanceTimersByTime(200);
  indicator.start();
  indicator.update(0.45);
  vi.advanceTimersByTime(400);
  expect(render).toHaveBeenLastCalledWith(45);
  indicator.finish();
  vi.advanceTimersByTime(0);
  expect(render).toHaveBeenLastCalledWith("complete");
  indicator.update(null);
  vi.advanceTimersByTime(600);
  expect(render).toHaveBeenLastCalledWith(null);
  indicator.finish();
  indicator.cancel();
  expect(vi.getTimerCount()).toBe(0);
});

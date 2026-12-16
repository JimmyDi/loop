import { expect, test } from "vitest";

import { desktopSize } from "./useDesktopViewport";

test("fits portrait, landscape and constrained virtual screens", () => {
  expect(desktopSize(750, 980)).toEqual({ width: 960, height: 1254 });
  expect(desktopSize(1920, 1080)).toEqual({ width: 1920, height: 1080 });
  expect(desktopSize(2560, 1600)).toEqual({ width: 1920, height: 1200 });
  expect(desktopSize(320, 1200)).toEqual({ width: 800, height: 1920 });
  expect(desktopSize(2000, 320)).toEqual({ width: 1920, height: 480 });
});

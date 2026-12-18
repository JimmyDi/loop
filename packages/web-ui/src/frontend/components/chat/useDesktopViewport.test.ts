import { expect, test } from "vitest";

import { desktopSize } from "./useDesktopViewport";

test.each([
  [750, 980, 800, 1045],
  [1024, 768, 1024, 768],
  [1280, 800, 1280, 800],
  [1920, 1080, 1349, 758],
  [2560, 1600, 1280, 800],
  [320, 1200, 800, 1280],
  [2000, 320, 1920, 480],
])(
  "fits a %i × %i panel within the framebuffer budget",
  (width, height, expectedWidth, expectedHeight) => {
    const size = desktopSize(width, height);
    expect(size).toEqual({ width: expectedWidth, height: expectedHeight });
    expect(size.width * size.height).toBeLessThanOrEqual(1280 * 800);
  },
);

import { expect, test } from "vitest";

import { treeWindow } from "./useVirtualTree";

test("fixed-height window clamps to the row list and caps overscan", () => {
  expect(treeWindow(0, 0, 1_200, 30)).toEqual({ start: 0, end: 0 });
  expect(treeWindow(2_000, 0, 1_200, 30)).toEqual({ start: 0, end: 50 });
  expect(treeWindow(2_000, 3_015, 1_200, 30)).toEqual({ start: 91, end: 151 });
  expect(treeWindow(2_000, 59_970, 1_200, 30)).toEqual({ start: 1989, end: 2_000 });
  expect(treeWindow(2_000, 440, 440, 44)).toEqual({ start: 0, end: 30 });
});

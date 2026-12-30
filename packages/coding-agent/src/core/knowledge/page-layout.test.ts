import { expect, test } from "vitest";
import { pageBlocks } from "./page-layout";

test.each([0.25, 1, 12])("orders columns below a full-width heading at scale %s", (scale) => {
  const fragment = (text: string, x: number, y: number, width = 60) => ({
    text,
    bounds: { x: x * scale, y: y * scale, width: width * scale, height: 10 * scale },
    confidence: 0.98,
  });
  const blocks = pageBlocks([
    fragment("right", 100, 24),
    fragment("heading", 0, 0, 160),
    fragment("left", 0, 24),
    fragment("end", 100, 37),
    fragment("next", 0, 37),
  ]);
  expect(blocks.map((b) => b.lines)).toEqual([["heading"], ["left", "next"], ["right", "end"]]);
  expect(blocks[1]).toMatchObject({ confidence: 0.98, width: 60 * scale, height: 23 * scale });
});

test("groups nearby fragments without inserting spaces between touching letters", () => {
  const part = (text: string, x: number) => ({ text, bounds: { x, y: 1, width: 10, height: 10 } });
  expect(pageBlocks([part("C", 24), part("A", 0), part("B", 10)])[0]?.lines).toEqual(["AB C"]);
  expect(pageBlocks([])).toEqual([]);
});

test("keeps a narrow side label separate from a wrapped paragraph in each band", () => {
  const fragment = (text: string, x: number, y: number, width: number) => ({
    text,
    bounds: { x, y, width, height: 10 },
  });
  const rows = [0, 40].flatMap((y) => [
    fragment("first", 28, y, 80),
    fragment("label", 0, y + 9, 20),
    fragment("last", 28, y + 12, 60),
  ]);
  expect(pageBlocks(rows).map((block) => block.lines)).toEqual([
    ["label"],
    ["first", "last"],
    ["label"],
    ["first", "last"],
  ]);
});

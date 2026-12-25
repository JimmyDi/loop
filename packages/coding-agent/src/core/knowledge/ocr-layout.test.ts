import { expect, test, vi } from "vitest";
import type { OcrLine } from "./ocr";
import { pdfLines } from "./ocr-layout";

const line = (text: string, confidence = 0.96): OcrLine => ({
  text,
  confidence,
  bounds: { x: 10, y: 10, width: 180, height: 40 },
});
const fragment = { ...line("0", 0.7), bounds: { x: 196, y: 33, width: 10, height: 10 } };

test.each([
  ["项目记录", "0", "。"],
  ["Hello world", "i", "!"],
  ["Total", "x", ":"],
])("uses recognized punctuation for %s", async (text, glyph, mark) => {
  const input = [line(text), { ...fragment, text: glyph }];
  const result = await pdfLines(input, async () => [line(text + mark, 0.99)]);
  expect(result.map((l) => l.text)).toEqual([text + mark]);
});

test("keeps detached digits when the model cannot confirm punctuation", async () => {
  const input = [line("编号"), fragment];
  for (const reading of [
    [],
    input,
    [line("编号0", 0.99)],
    [line("编号。", 0.6)],
    [line("其他。", 0.99)],
  ]) {
    expect(await pdfLines(input, async () => reading)).toEqual(input);
  }
  const read = vi.fn();
  for (const token of [
    line("0"),
    line("O"),
    { ...fragment, confidence: 0.99 },
    { ...fragment, bounds: { ...fragment.bounds, y: 80 } },
    { ...fragment, bounds: { ...fragment.bounds, x: 280 } },
  ]) {
    const pair = [line("Total"), token];
    expect(await pdfLines(pair, read)).toEqual(pair);
  }
  expect(read).not.toHaveBeenCalled();
});

test.each([
  ["O7", "07"],
  ["I2", "12"],
  ["B8", "88"],
  ["0K", "OK"],
  ["c0de", "code"],
])(
  "uses matching crop readings for %s without rewriting separators",
  async (original, replacement) => {
    const source = line("REPORT / ITEM " + original, 0.84);
    const read = vi.fn(async () => [line("REPORT"), line("ITEM"), line(replacement)]);
    expect((await pdfLines([source], read))[0]?.text).toBe("REPORT / ITEM " + replacement);
    expect(read.mock.calls).toEqual([
      [source.bounds, "native"],
      [source.bounds, "normalized"],
    ]);
  },
);

test("preserves original text on disagreement, weak evidence or context changes", async () => {
  const input = [line("ID O7", 0.82)];
  for (const reading of [
    [],
    [line("ID 07", 0.6)],
    [line("ID O7")],
    [line("ID 08")],
    [line("XX 07")],
    [line("ID 007")],
  ]) {
    expect(
      await pdfLines(input, async (_, size) => (size === "native" ? [line("ID 07")] : reading)),
    ).toEqual(input);
  }
  const keep = [line("ID O7"), line("O", 0.5), line("0", 0.7)];
  const read = vi.fn();
  expect(await pdfLines(keep, read)).toEqual(keep);
  expect(read).not.toHaveBeenCalled();
});

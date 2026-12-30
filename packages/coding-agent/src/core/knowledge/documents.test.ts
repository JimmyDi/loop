import { expect, test } from "vitest";
import { splitDocument } from "./documents";
import { knowledgeLimits } from "./limits";

test("packs complete blocks without crossing physical pages, including blank pages", () => {
  const rows = ["Page 1", "A".repeat(250), "B".repeat(240), "Page 2", "Page 3", "C"];
  const parts = splitDocument(rows.join(String.fromCharCode(10)), {
    kind: "page",
    sections: [1, 4, 5].map((line) => ({ title: "", level: 1, line })),
    blocks: [2, 3, 6].map((line) => ({ line, x: 0, y: 0, width: 1, height: 1 })),
  });
  expect(parts.map((p) => [p.line, p.last])).toEqual([
    [1, 2],
    [3, 3],
    [4, 4],
    [5, 6],
  ]);
  expect(parts.map((p) => p.body).join(String.fromCharCode(10))).toBe(
    rows.join(String.fromCharCode(10)),
  );
});

test("limits sliding overlap to a long page and preserves UTF-16 boundaries", () => {
  const text = ["Page 1", "😀".repeat(600), "Page 2", "end"].join(String.fromCharCode(10));
  const parts = splitDocument(text, {
    kind: "page",
    sections: [1, 3].map((line) => ({ title: "", level: 1, line })),
  });
  expect(parts.at(-1)).toMatchObject({ line: 3, last: 4 });
  for (const part of parts.slice(0, -1)) {
    expect(part.last).toBeLessThan(3);
    expect(part.body.length).toBeLessThanOrEqual(knowledgeLimits.passageCharacters);
    expect(Buffer.from(part.body).toString()).toBe(part.body);
  }
});

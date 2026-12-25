import { expect, test } from "vitest";
import { compactSources, parseCitation } from "./citation-ranges";
import { messageText } from "./message-text";
import type { Message } from "./protocol";

const link = (pairs: string, id = "doc") =>
  "[source](#cite/knowledge/" + id + "/line/" + pairs + ")";

test("one source per claim preserves gaps and collapses contiguous and overlapping pairs", () => {
  const text =
    "First " +
    link("11/15") +
    " " +
    link("1/3") +
    link("4/5") +
    link("3/6") +
    ". Second " +
    link("8/10") +
    link("11/15");
  const expected = "First " + link("1/6/11/15") + ". Second " + link("8/15");
  const content = [{ type: "text", text }];
  expect(messageText({ role: "assistant", content } as Message)).toBe(expected);
  expect(messageText({ role: "user", content } as Message)).toBe(text);
  expect(compactSources(expected)).toBe(expected);
  expect(parseCitation("#cite/knowledge/doc/line/1/6/11/15")?.ranges).toEqual([
    { start: 1, end: 6 },
    { start: 11, end: 15 },
  ]);
  expect(parseCitation("#cite/knowledge/doc/line/1/6/11")).toBeUndefined();
});

test("retains unrelated links, literal code, invalid ranges and separate claims", () => {
  const pair = link("1/2") + link("5/7");
  const tick = String.fromCharCode(96);
  const text = [
    link("1/2") + link("5/7", "other"),
    link("1/2") + link("5/3"),
    tick + pair + tick,
    "~~~",
    pair,
    "~~~",
    link("1/2"),
    link("5/7"),
  ].join(String.fromCharCode(10));
  expect(compactSources(text)).toBe(text);
});

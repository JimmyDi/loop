import { expect, test } from "vitest";

import { renderCodemodeOutput } from "./output";

test("retains explicit image output and failure details independently of text truncation", () => {
  const content = renderCodemodeOutput({
    ok: false,
    error: { kind: "script", message: "fixture error" },
    output: [
      { type: "text", text: "😀".repeat(20000) },
      { type: "image", data: "AA==", mimeType: "image/png" },
    ],
    calls: [{ name: "fixture", status: "ok", durationMs: 1 }],
  });
  expect(content.some((block) => block.type === "image")).toBe(true);
  expect(JSON.stringify(content)).toContain("fixture error");
  expect(JSON.stringify(content)).toContain("not rolled back");
  expect(JSON.stringify(content)).not.toContain("�");
});

test("caller options cannot enlarge text output or unbounded rejected-call summaries", () => {
  const result = {
    ok: true as const,
    value: undefined,
    storeWrites: { set: {}, delete: [] },
    output: [{ type: "text" as const, text: "文".repeat(4000) }],
    calls: Array.from({ length: 1000 }, () => ({
      name: "fixture",
      status: "error" as const,
      durationMs: 0,
    })),
  };
  expect(() => renderCodemodeOutput(result, 100_000)).toThrow(
    /Script overflow[\s\S]*Nested calls[\s\S]*additional calls omitted/,
  );
  const content = renderCodemodeOutput(result, 100_000, false);
  expect(JSON.stringify(content)).toContain("TRUNCATED output");
  expect(JSON.stringify(content)).toContain("additional calls omitted");
  expect(JSON.stringify(content)).toContain("Nested calls");
  expect(JSON.stringify(content).length).toBeLessThan(5000);
});

test("keeps complete nested array items and reports counts and payload sizes when strict is false", () => {
  const first = { values: [1, 2], label: 'a,]"' };
  const source = JSON.stringify([first, "x".repeat(600)]);
  const [block] = renderCodemodeOutput(
    { ok: true, output: [], value: source, calls: [], storeWrites: { set: {}, delete: [] } },
    100,
    false,
  );
  if (block?.type !== "text") throw new Error("Missing output");
  expect(block.text).toMatch(/^Script completed with TRUNCATED output/);
  expect(block.text).toContain("/" + source.length + " bytes, showing 1 of 2 items");
  expect(JSON.parse(block.text.split("\n")[2]!)).toEqual([first]);
  expect(block.text.length).toBeLessThanOrEqual(400);
});

test("keeps complete lines and warns even for zero budget when strict is false", () => {
  const result = {
    ok: true as const,
    output: [],
    value: "first\nsecond\n" + "x".repeat(600),
    calls: [],
    storeWrites: { set: {}, delete: [] },
  };
  expect(renderCodemodeOutput(result, 100, false)[0]).toMatchObject({
    text: expect.stringMatching(/showing 2 of 3 lines.*\n.*\nfirst\nsecond$/),
  });
  expect(renderCodemodeOutput(result, 0, false)[0]).toMatchObject({
    text: expect.stringContaining("kept ~0/"),
  });
});

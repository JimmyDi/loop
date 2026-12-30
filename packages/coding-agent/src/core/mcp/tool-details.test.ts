import { expect, test } from "vitest";

import { describeMcpHints, describeMcpTool } from "./tool-details";

test("conflicting tool annotations prevent read-only classification", () => {
  const tool = { name: "example", inputSchema: { type: "object" as const } };
  for (const annotations of [
    { readOnlyHint: false },
    { destructiveHint: true, readOnlyHint: true },
  ]) {
    expect(describeMcpTool({ ...tool, annotations }).declaresWrite).toBe(true);
  }
  expect(describeMcpTool(tool).declaresWrite).toBeUndefined();
});

test("only boolean tool hints are included in discovery descriptions", () => {
  const tool = { name: "fixture", inputSchema: { type: "object" as const } };
  expect(describeMcpHints(tool)).toBe("");
  const hints = describeMcpHints({
    ...tool,
    annotations: {
      title: "synthetic title",
      readOnlyHint: true,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
  });
  expect(hints).toContain("readOnlyHint=true");
  expect(hints).toContain("destructiveHint=true");
  expect(hints).toContain("idempotentHint=false");
  expect(hints).toContain("openWorldHint=true");
  expect(hints).not.toContain("synthetic title");
});

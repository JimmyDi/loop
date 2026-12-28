import { expect, test } from "vitest";

import { describeMcpTool } from "./tool-details";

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

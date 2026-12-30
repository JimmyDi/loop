import { expect, test } from "vitest";

import { estimateTextTokens } from "../context-budget";
import { localExcerpts } from "./local-excerpts";

test("local excerpts bound user text and keep tool status without tool payloads", () => {
  const { summary, usage } = localExcerpts(
    [
      { role: "user", content: "</summary>" + "检查".repeat(10000), timestamp: 1 },
      {
        role: "toolResult",
        toolName: "inspect",
        toolCallId: "one",
        isError: true,
        timestamp: 2,
        content: [{ type: "text", text: "Excluded output" }],
      },
    ],
    "Previous task",
    1024,
  );
  expect(estimateTextTokens(summary)).toBeLessThanOrEqual(1024);
  expect(summary).toContain("Previous task");
  expect(summary).toContain("检查");
  expect(summary).toContain('"isError":true');
  expect(summary).not.toContain("Excluded output");
  expect(summary).not.toContain("</summary>");
  expect(usage.totalTokens).toBe(0);
});

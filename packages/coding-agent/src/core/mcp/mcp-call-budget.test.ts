import { expect, test, vi } from "vitest";

import { McpCallBudget } from "./mcp-call-budget";

test("a script learns the last matching duration and reports how much time remains", () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  try {
    const script = new McpCallBudget(100, 0);
    const args = { range: { from: 1, to: 3 } };
    script.forCall("first", args, 100).record(80);
    clock.mockReturnValue(30);
    const repeat = script.forCall("first", { range: { to: 3, from: 1 } }, 100);
    expect(repeat.check).toThrow(/80 ms.*70 ms/);
    expect(script.forCall("second", args, 100).check).not.toThrow();
    expect(script.forCall("first", { range: { from: 2, to: 3 } }, 100).check).not.toThrow();
    expect(new McpCallBudget(100, 0).forCall("first", args, 100).check).not.toThrow();
  } finally {
    clock.mockRestore();
  }
});

test("a script minimum still applies after a faster call and includes approval time", () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  try {
    const script = new McpCallBudget(100, 40);
    script.forCall("poll", {}, 60).record(5);
    const next = script.forCall("poll", {}, 60);
    expect(next.check).not.toThrow();
    expect(script.forCall("other", {}, 40).check).toThrow(/40 ms.*MCP call deadline/);
    clock.mockReturnValue(60);
    expect(next.check).toThrow(/40 ms.*40 ms/);
  } finally {
    clock.mockRestore();
  }
});

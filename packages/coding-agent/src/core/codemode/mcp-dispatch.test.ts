import { expect, test, vi } from "vitest";

import { McpToolResultError } from "../mcp/connection-errors";
import type { McpTool } from "../mcp/mcp-tools";
import { McpDispatch } from "./mcp-dispatch";

const fixture = (name: string, declaresWrite: boolean): McpTool => ({
  name,
  description: "fixture",
  parameters: { type: "object" },
  mcp: { serverId: "fixture", toolName: name, declaresWrite },
  execute: async () => [],
});
const send = fixture("send", true);
const sent = fixture("sent", false);
const remove = fixture("remove", true);
const server = { id: "fixture", name: "Fixture", toolNames: [send.name, sent.name, remove.name] };
const signal = new AbortController().signal;
const validate = (_: unknown, input: unknown) => input as Record<string, unknown>;

test("a new uncertain dispatch after authoritative non-execution gets its own status checks", async () => {
  vi.useFakeTimers();
  try {
    const history = new McpDispatch([send, sent], [server], validate, {
      resolve: ({ toolName }) =>
        toolName === "send"
          ? { operationId: "one", toolName: "sent", args: {}, classify: () => "not_applied" }
          : undefined,
    });
    const calls: string[] = [];
    const dispatch = async (tool: { name: string }) => {
      calls.push(tool.name);
      if (tool === send) throw McpToolResultError.unknown("lost");
      return [];
    };
    await expect(history.call(send, {}, signal, dispatch)).rejects.toThrow("lost");
    expect(calls).toEqual(["send", "sent"]);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(history.call(send, {}, signal, dispatch)).rejects.toThrow("lost");
    expect(calls).toEqual(["send", "sent", "send", "sent"]);
  } finally {
    vi.useRealTimers();
  }
});

test("declared writes cannot be used as checks and paused attempts do not reserve unrelated calls", async () => {
  const history = new McpDispatch([send, sent, remove], [server], validate, {});
  const dispatch = vi.fn(async () => {
    throw McpToolResultError.unknown("lost");
  });
  await expect(history.call(send, {}, signal, dispatch)).rejects.toThrow();
  await expect(history.verify([1, "remove", {}], signal, dispatch)).rejects.toThrow("read-only");
  expect(dispatch).toHaveBeenCalledTimes(1);
  await expect(
    history.verify([1, "sent", {}], signal, async () => {
      throw new Error("denied");
    }),
  ).rejects.toThrow("denied");
  await expect(history.verify([1, "sent", { other: true }], signal, dispatch)).rejects.toThrow(
    "paused",
  );
  await expect(history.call(sent, { other: true }, signal, async () => [])).resolves.toEqual([]);
});

test("a confirmed check supersedes the unknown diagnostic and a successful business ID cannot replay", async () => {
  const history = new McpDispatch([send, sent], [server], validate, {
    resolve: ({ toolName, args }) =>
      toolName === "send"
        ? { operationId: String(args.key), toolName: "sent", args: {}, classify: () => "confirmed" }
        : undefined,
  });
  const lost = vi.fn(async (tool: { name: string }) => {
    if (tool === send) throw McpToolResultError.unknown("Reply lost.");
    return [];
  });
  await expect(history.call(send, { key: "one" }, signal, lost)).rejects.toThrow(
    "MCP operation confirmed",
  );
  const success = vi.fn(async () => []);
  await history.call(send, { key: "two" }, signal, success);
  await expect(history.call(send, { key: "two", other: true }, signal, success)).rejects.toThrow(
    "already completed",
  );
  expect(success).toHaveBeenCalledTimes(1);
});

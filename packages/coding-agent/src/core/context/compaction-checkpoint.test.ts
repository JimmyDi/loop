import { expect, test } from "vitest";

import { validateCompactions } from "./compaction-checkpoint";

test("rejects invalid, duplicate or nonadvancing checkpoint boundaries", () => {
  const messages = [0, 1, 2].map((timestamp) => ({
    role: "user" as const,
    content: "Task",
    timestamp,
  }));
  const checkpoint = {
    id: "00000000-0000-4000-8000-000000000001",
    firstKeptMessageIndex: 1,
    historyMessageCount: 3,
    summary: "Earlier task",
    timestamp: 1,
    provider: "fixture",
    model: "fixture",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
  };
  expect(() => validateCompactions([checkpoint], messages)).not.toThrow();
  for (const value of [
    null,
    [checkpoint, checkpoint],
    [{ ...checkpoint, firstKeptMessageIndex: 0 }],
    [{ ...checkpoint, firstKeptMessageIndex: 3 }],
    [{ ...checkpoint, summary: " " }],
    [{ ...checkpoint, historyMessageCount: 4 }],
  ])
    expect(() => validateCompactions(value, messages)).toThrow("Invalid compaction checkpoints");
});

test("tool boundaries advance across complete batches and cannot cross another request", () => {
  const roles = [
    "user",
    "assistant",
    "toolResult",
    "toolResult",
    "assistant",
    "toolResult",
    "user",
    "assistant",
    "toolResult",
  ] as const;
  const messages = roles.map((role) => ({ role }));
  const checkpoint = {
    id: crypto.randomUUID(),
    firstKeptMessageIndex: 0,
    toolBatchEndIndex: 4,
    historyMessageCount: 6,
    summary: "Progress",
    timestamp: 1,
    provider: "fixture",
    model: "fixture",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
  };
  const next = { ...checkpoint, id: crypto.randomUUID(), toolBatchEndIndex: 6 };
  expect(() => validateCompactions([checkpoint, next], messages)).not.toThrow();
  expect(() => validateCompactions([next, checkpoint], messages)).toThrow();
  for (const toolBatchEndIndex of [0, 2, 3, 5, 9]) {
    expect(() =>
      validateCompactions([{ ...checkpoint, historyMessageCount: 9, toolBatchEndIndex }], messages),
    ).toThrow();
  }
  expect(() => validateCompactions([{ ...next, historyMessageCount: 4 }], messages)).toThrow();
});

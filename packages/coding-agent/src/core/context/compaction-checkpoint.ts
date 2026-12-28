import type { Message, Usage } from "@earendil-works/pi-ai";

export type CompactionCheckpoint = {
  id: string;
  firstKeptMessageIndex: number;
  /** Exclusive end of summarized tool batches following the retained user message. */
  toolBatchEndIndex?: number;
  historyMessageCount: number;
  summary: string;
  local?: true;
  timestamp: number;
  provider: string;
  model: string;
  usage: Usage;
};

export const retainsMessage = (index: number, checkpoint: CompactionCheckpoint): boolean =>
  index === checkpoint.firstKeptMessageIndex ||
  index >= (checkpoint.toolBatchEndIndex ?? checkpoint.firstKeptMessageIndex);

export const validateCompactions = (
  value: unknown,
  messages: readonly Pick<Message, "role">[],
): void => {
  if (value === undefined) return;
  if (!Array.isArray(value)) throw new Error("Invalid compaction checkpoints");
  let previous = 0;
  let anchor = 0;
  const ids = new Set<string>();
  for (const entry of value) {
    if (
      !entry ||
      typeof entry.id !== "string" ||
      !/^[a-f0-9-]{36}$/.test(entry.id) ||
      ids.has(entry.id) ||
      !Number.isSafeInteger(entry.firstKeptMessageIndex) ||
      entry.firstKeptMessageIndex < anchor ||
      (entry.firstKeptMessageIndex === anchor &&
        (entry.toolBatchEndIndex ?? entry.firstKeptMessageIndex) <= previous) ||
      !Number.isSafeInteger(entry.historyMessageCount) ||
      entry.historyMessageCount > messages.length ||
      entry.firstKeptMessageIndex >= entry.historyMessageCount ||
      messages[entry.firstKeptMessageIndex]?.role !== "user" ||
      (entry.toolBatchEndIndex !== undefined &&
        (!Number.isSafeInteger(entry.toolBatchEndIndex) ||
          entry.toolBatchEndIndex <= entry.firstKeptMessageIndex ||
          entry.toolBatchEndIndex > entry.historyMessageCount ||
          messages[entry.toolBatchEndIndex - 1]?.role !== "toolResult" ||
          messages[entry.toolBatchEndIndex]?.role === "toolResult" ||
          messages
            .slice(entry.firstKeptMessageIndex + 1, entry.toolBatchEndIndex)
            .some((message) => message.role === "user"))) ||
      (entry.local !== undefined && entry.local !== true) ||
      typeof entry.summary !== "string" ||
      !entry.summary.trim() ||
      !Number.isSafeInteger(entry.timestamp) ||
      entry.timestamp < 0 ||
      typeof entry.provider !== "string" ||
      typeof entry.model !== "string" ||
      !entry.usage ||
      typeof entry.usage !== "object" ||
      ["input", "output", "cacheRead", "cacheWrite", "totalTokens"].some(
        (key) => !Number.isFinite(entry.usage[key]) || entry.usage[key] < 0,
      )
    )
      throw new Error("Invalid compaction checkpoints");
    ids.add(entry.id);
    anchor = entry.firstKeptMessageIndex;
    previous = entry.toolBatchEndIndex ?? anchor;
  }
};

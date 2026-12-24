import type { Message } from "@earendil-works/pi-ai";

import { estimateMessageTokens } from "../context-budget";
import type { projectModelInput } from "../model-input-projection";
import type { CompactionCheckpoint } from "./compaction-checkpoint";
import { retainsMessage } from "./compaction-checkpoint";
import { NothingToCompactError } from "./compaction-error";

type CompactionPlan = {
  firstKeptMessageIndex: number;
  toolBatchEndIndex?: number;
  messages: Message[];
};

/** Prefer whole turns. Automatic preflight can also fold completed tool batches. */
export const planCompaction = (
  messages: readonly Message[],
  projected: ReturnType<typeof projectModelInput>,
  previous?: CompactionCheckpoint,
  keepRecentTokens = 20000,
  automatic?: { messageLimit: number; requireBatch: boolean },
): CompactionPlan => {
  const start = previous?.firstKeptMessageIndex ?? 0;
  const turns = messages.flatMap((message, index) =>
    message.role === "user" && index >= start ? [index] : [],
  );
  const latest = turns.at(-1);
  if (latest === undefined || (!automatic && turns.length < 2)) throw new NothingToCompactError();
  const sizes = Array<number>(messages.length).fill(0);
  const retained = projected.messages.flatMap((message, index) => {
    const origin = projected.projection.sources[index]!.messageIndex;
    if (previous && !retainsMessage(origin, previous)) return [];
    sizes[origin] = sizes[origin]! + estimateMessageTokens(message);
    return [{ message, origin }];
  });
  const through = (end: number) =>
    structuredClone(retained.filter(({ origin }) => origin < end).map(({ message }) => message));
  if (
    automatic &&
    messages.at(-1)?.role === "toolResult" &&
    (automatic.requireBatch ||
      turns.length === 1 ||
      sizes.slice(latest).reduce((sum, size) => sum + size, 0) > automatic.messageLimit)
  ) {
    // The session validates pairing before preflight. Keep a suffix of complete batches.
    const startBatch = Math.max(latest + 1, previous?.toolBatchEndIndex ?? 0);
    let recent = sizes[latest]!;
    let end = messages.length;
    for (let index = messages.length - 1; index >= startBatch; index--) {
      recent += sizes[index]!;
      if (messages[index]?.role !== "assistant") continue;
      if (recent > keepRecentTokens) {
        return { firstKeptMessageIndex: latest, toolBatchEndIndex: end, messages: through(end) };
      }
      if (messages[index - 1]?.role === "toolResult") end = index;
    }
  }
  let firstKeptMessageIndex = latest;
  let tokens = 0;
  for (let turn = turns.length - 1; turn >= 0; turn--) {
    const index = turns[turn]!;
    const end = turns[turn + 1] ?? messages.length;
    const size = sizes.slice(index, end).reduce((sum, tokens) => sum + tokens, 0);
    if (turn < turns.length - 1 && tokens + size > keepRecentTokens) break;
    tokens += size;
    firstKeptMessageIndex = index;
  }
  if (firstKeptMessageIndex === turns[0]) throw new NothingToCompactError();
  return {
    firstKeptMessageIndex,
    messages: through(firstKeptMessageIndex),
  };
};

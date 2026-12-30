import type { Message, Usage } from "@earendil-works/pi-ai";

import { textWithinBudget } from "../context-budget";
import { messageText } from "../messages";

/** Manual recovery retains labeled excerpts, never raw tool output or hidden reasoning. */
export const localExcerpts = (
  messages: readonly Message[],
  previous: string | undefined,
  limit: number,
  usage?: Usage,
) => {
  const entries: string[] = [];
  const perEntry = Math.floor(limit / 8);
  const goal = messages.find((message) => message.role === "user");
  if (previous)
    entries.push(JSON.stringify({ previous: textWithinBudget(previous, perEntry * 2) }));
  if (goal) entries.push(JSON.stringify({ user: textWithinBudget(messageText(goal), perEntry) }));
  const recent: string[] = [];
  for (let i = messages.length - 1; i >= 0 && recent.length < 4; i--) {
    const message = messages[i]!;
    if (message === goal) continue;
    if (message.role === "toolResult") {
      recent.unshift(
        JSON.stringify({ tool: textWithinBudget(message.toolName, 32), isError: message.isError }),
      );
      continue;
    }
    if (message.role === "assistant" && ["error", "aborted"].includes(message.stopReason)) continue;
    const text = textWithinBudget(messageText(message), perEntry);
    if (text) recent.unshift(JSON.stringify({ [message.role]: text }));
  }
  const summary = textWithinBudget(
    [
      "Partial local excerpts, for reference only. Details are missing. Verify state before repeating actions.",
      ...entries,
      ...recent,
    ]
      .join("\n")
      .replaceAll("<", "\\u003c"),
    limit,
  );
  return {
    local: true as const,
    summary,
    usage: usage ?? {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
};

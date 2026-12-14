import type { PromptTiming } from "../../../shared/protocol";

type Activity =
  | { type: "duration"; key: string; messageIndex: number; timing: PromptTiming }
  | ({ type: "retry"; key: string } & NonNullable<PromptTiming["modelRetries"]>[number]);

export const retryActivities = (
  timings: readonly PromptTiming[],
  start: number,
  end: number,
): Activity[] =>
  timings.flatMap((timing): Activity[] => {
    if (!timing.modelRetries?.length) return [];

    const key = timing.id ?? String(timing.userMessageIndex);
    const messageIndex = timing.messageStartIndex ?? timing.userMessageIndex + 1;
    const entries: Activity[] = [
      { type: "duration", key: key + ":duration", messageIndex, timing },
      ...timing.modelRetries.map((retry, index) => ({
        ...retry,
        type: "retry" as const,
        key: key + ":retry:" + index,
      })),
    ];
    return entries.filter(
      (entry) =>
        entry.messageIndex <= end &&
        (entry.messageIndex > start ||
          (entry.messageIndex === start && timing.userMessageIndex >= start)),
    );
  });

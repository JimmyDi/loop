import type { Message, PromptTiming } from "../../../shared/protocol";

type Activity =
  | { type: "duration"; key: string; messageIndex: number; timing: PromptTiming }
  | ({ type: "retry"; key: string } & NonNullable<PromptTiming["modelRetries"]>[number]);

// Providers can stream a diagnostic followed by a multi-line response body.
const diagnostic = /^[ \t]*(?:error(?: code)?:|(?:net::)?(?:ERR_|UND_ERR_|ECONNRESET|ETIMEDOUT))/im;

const retryText = (text: string) => {
  const start = text.search(diagnostic);
  return start < 0 ? text : text.slice(0, start).trimEnd();
};

type Assistant = Extract<Message, { role: "assistant" }>;

export const withoutRetryDetails = (message: Assistant): Assistant => {
  const index = message.content.findIndex(
    (part) => part.type === "text" && diagnostic.test(part.text),
  );
  const part = message.content[index];
  if (part?.type !== "text") return message;
  const content = message.content.slice(0, index);
  const text = retryText(part.text);
  if (text) content.push({ ...part, text });
  content.push(...message.content.slice(index + 1).filter((item) => item.type !== "text"));
  return { ...message, content };
};

// Consecutive attempts without new output share a single saved counter.
const retryAttempts = (attempt: number, previous = 0) =>
  Array.from({ length: attempt - previous }, (_, index) => previous + index + 1);

export const pendingRetryRows = (retry: { attempt: number; maxRetries: number }) =>
  retryAttempts(retry.attempt).map((attempt) => ({
    attempt,
    maxRetries: retry.maxRetries,
    active: attempt === retry.attempt,
  }));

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
      ...timing.modelRetries.flatMap((retry, index, retries) => {
        const prior = retries[index - 1];
        const previous = prior?.messageIndex === retry.messageIndex ? prior.attempt : 0;
        return retryAttempts(retry.attempt, previous).map(
          (attempt): Activity => ({
            ...retry,
            attempt,
            partialText:
              attempt === previous + 1 && retry.partialText
                ? retryText(retry.partialText)
                : undefined,
            type: "retry",
            key: key + ":retry:" + retry.messageIndex + ":" + attempt,
          }),
        );
      }),
    ];
    return entries.filter(
      (entry) =>
        entry.messageIndex <= end &&
        (entry.messageIndex > start ||
          (entry.messageIndex === start && timing.userMessageIndex >= start)),
    );
  });

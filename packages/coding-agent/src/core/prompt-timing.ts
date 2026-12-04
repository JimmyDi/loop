import type { Message } from "@earendil-works/pi-ai";

import type { ModelRetry } from "./models/model-retry";

/** Prompt wall time, independent of model content phases and presentation. */
export type PromptTiming = {
  id?: string;
  userMessageIndex: number;
  messageStartIndex?: number;
  messageEndIndex?: number;
  startedAt: number;
  finishedAt?: number;
  stopped?: boolean;
  modelRetries?: Array<ModelRetry & { messageIndex: number; partialText?: string }>;
};

export const validatePromptTimings = (value: unknown, messages: readonly Message[]): void => {
  if (value === undefined) return;
  if (!Array.isArray(value)) throw new Error("Invalid prompt timings");

  let previous = -1;
  let previousEnd = -1;
  const ids = new Set<string>();
  for (const timing of value) {
    if (
      !timing ||
      !Number.isSafeInteger(timing.userMessageIndex) ||
      timing.userMessageIndex < previous ||
      (timing.userMessageIndex === previous && timing.messageStartIndex === undefined) ||
      messages[timing.userMessageIndex]?.role !== "user" ||
      !Number.isSafeInteger(timing.startedAt) ||
      timing.startedAt < 0 ||
      !Number.isSafeInteger(timing.finishedAt) ||
      timing.finishedAt < timing.startedAt
    )
      throw new Error("Invalid prompt timings");

    if (timing.messageStartIndex !== undefined) {
      if (
        typeof timing.id !== "string" ||
        !timing.id ||
        ids.has(timing.id) ||
        !Number.isSafeInteger(timing.messageStartIndex) ||
        timing.messageStartIndex <= timing.userMessageIndex ||
        timing.messageStartIndex < previousEnd ||
        !Number.isSafeInteger(timing.messageEndIndex) ||
        timing.messageEndIndex < timing.messageStartIndex ||
        timing.messageEndIndex > messages.length ||
        (timing.stopped !== undefined && typeof timing.stopped !== "boolean")
      )
        throw new Error("Invalid prompt timings");
      ids.add(timing.id);
      previousEnd = timing.messageEndIndex;
    } else if (
      timing.id !== undefined ||
      timing.messageEndIndex !== undefined ||
      timing.stopped !== undefined
    ) {
      throw new Error("Invalid prompt timings");
    }

    if (timing.modelRetries !== undefined) {
      if (!Array.isArray(timing.modelRetries) || timing.messageStartIndex === undefined)
        throw new Error("Invalid model retry history");
      let previousRetry = timing.messageStartIndex - 1;
      let previousAttempt = 0;
      for (const retry of timing.modelRetries) {
        if (
          !retry ||
          !Number.isSafeInteger(retry.messageIndex) ||
          retry.messageIndex < timing.messageStartIndex ||
          retry.messageIndex < previousRetry ||
          (retry.messageIndex === previousRetry &&
            (retry.attempt <= previousAttempt || !retry.partialText)) ||
          (retry.partialText !== undefined && typeof retry.partialText !== "string") ||
          retry.messageIndex > timing.messageEndIndex ||
          !Number.isSafeInteger(retry.attempt) ||
          !Number.isSafeInteger(retry.maxRetries) ||
          retry.attempt < 1 ||
          retry.attempt > retry.maxRetries
        )
          throw new Error("Invalid model retry history");
        previousRetry = retry.messageIndex;
        previousAttempt = retry.attempt;
      }
    }

    previous = timing.userMessageIndex;
  }
};

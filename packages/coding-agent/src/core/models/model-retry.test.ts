import {
  createAssistantMessageEventStream,
  isRetryableAssistantError,
} from "@earendil-works/pi-ai";
import type { AssistantMessage, AssistantMessageEvent, Model } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";

import { withModelRetry } from "./model-retry";

const assistantError = (errorMessage: string) => {
  const stream = createAssistantMessageEventStream();
  const error: AssistantMessage = {
    role: "assistant",
    api: "openai-completions",
    provider: "fixture",
    model: "fixture",
    timestamp: 0,
    content: [],
    stopReason: "error",
    errorMessage,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  stream.push({ type: "error", reason: "error", error });
  return stream;
};

const model = { api: "openai-completions" } as Model<"openai-completions">;

const collect = async (stream: AsyncIterable<AssistantMessageEvent>) => {
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
};

test("only the last error is emitted after five retries", async () => {
  let requests = 0;
  const report = vi.fn();
  const stream = withModelRetry(
    async (options) => {
      expect(options.maxRetries).toBe(0);
      requests++;
      await options.onResponse?.({ status: 503, headers: { "retry-after-ms": "1" } }, model);
      return assistantError("Service unavailable " + requests);
    },
    {},
    createAssistantMessageEventStream(),
    isRetryableAssistantError,
    report,
  );
  const events = await collect(stream);
  expect(requests).toBe(6);
  expect(report.mock.calls.flat()).toEqual(
    [1, 2, 3, 4, 5].map((attempt) => ({ attempt, maxRetries: 5 })),
  );
  expect(events).toHaveLength(1);
  expect(await stream.result()).toMatchObject({ errorMessage: "Service unavailable 6" });
});

test.each([
  [401, "401 Unauthorized", "1"],
  [429, "429 insufficient_quota", "1"],
  [503, "503 Service unavailable", "120"],
])(
  "permanent errors and over-cap provider delays surface immediately (%s)",
  async (status, error, delay) => {
    const stream = withModelRetry(
      async (options) => {
        await options.onResponse?.({ status, headers: { "retry-after": delay } }, model);
        return assistantError(error);
      },
      {},
      createAssistantMessageEventStream(),
      isRetryableAssistantError,
      () => {
        throw new Error("Unexpected retry");
      },
    );
    expect(await stream.result()).toMatchObject({ errorMessage: error });
  },
);

test("cancellation interrupts retry backoff and prevents another request", async () => {
  const controller = new AbortController();
  const scheduled = Promise.withResolvers<void>();
  const open = vi.fn(() => assistantError("Connection error"));
  const stream = withModelRetry(
    open,
    { signal: controller.signal },
    createAssistantMessageEventStream(),
    isRetryableAssistantError,
    () => scheduled.resolve(),
  );
  const consuming = collect(stream);
  const stopped = expect(consuming).rejects.toMatchObject({ name: "AbortError" });
  await scheduled.promise;
  controller.abort();
  await stopped;
  expect(open).toHaveBeenCalledTimes(1);
});

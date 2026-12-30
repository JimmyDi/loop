import {
  createAssistantMessageEventStream,
  isRetryableAssistantError,
} from "@earendil-works/pi-ai";
import type { AssistantMessage, AssistantMessageEvent, Model } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";

import { withModelRetry } from "./model-retry";

const assistantMessage = (): AssistantMessage => ({
  role: "assistant",
  api: "openai-completions",
  provider: "fixture",
  model: "fixture",
  timestamp: 0,
  content: [],
  stopReason: "stop",
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});

const assistantError = (errorMessage: string, overrides: Partial<AssistantMessage> = {}) => {
  const stream = createAssistantMessageEventStream();
  const error: AssistantMessage = {
    ...assistantMessage(),
    stopReason: "error",
    errorMessage,
    ...overrides,
  };
  stream.push({ type: "error", reason: "error", error });
  return stream;
};

const model = { api: "openai-completions" } as Model<"openai-completions">;

const networkChange = "Error: Check your connection. Error Code: net::ERR_NETWORK_CHANGED.";

const connectionClosed = "Error: Check your connection. Error Code: net::ERR_CONNECTION_CLOSED.";

const streamTerminated = "Error: Server error. Stream terminated";

const googleError = (text: string, reason = "OTHER") =>
  assistantError("Provider stopped with: " + reason, {
    api: "google-generative-ai",
    rawStopReason: reason,
    content: [{ type: "text", text }],
  });

const collect = async (stream: AsyncIterable<AssistantMessageEvent>) => {
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
};

test.each([networkChange, connectionClosed, streamTerminated])(
  "Google OTHER retries %s and accepts a successful reply quoting the diagnostic",
  async (diagnostic) => {
    let requests = 0;
    const report = vi.fn();
    const stream = withModelRetry(
      async (options) => {
        await options.onResponse?.({ status: 200, headers: {} }, model);
        requests++;
        if (requests === 1) return googleError(diagnostic);
        const recovered = createAssistantMessageEventStream();
        recovered.push({
          type: "done",
          reason: "stop",
          message: {
            ...assistantMessage(),
            api: "google-generative-ai",
            content: [{ type: "text", text: diagnostic }],
          },
        });
        return recovered;
      },
      { maxRetryDelayMs: 1 },
      createAssistantMessageEventStream(),
      isRetryableAssistantError,
      report,
    );
    expect((await collect(stream)).map((event) => event.type)).toEqual(["done"]);
    expect(requests).toBe(2);
    expect(report).toHaveBeenCalledWith({ attempt: 1, maxRetries: 5 });
  },
);

test.each([
  [200, "OTHER", "Example: " + networkChange],
  [200, "OTHER", "Example: " + streamTerminated],
  [200, "OTHER", "Draft. " + streamTerminated + ". More explanation."],
  [200, "OTHER", "Error: Authentication failed. Stream terminated"],
  [200, "OTHER", "Error: Server error. Stream terminated by user"],
  [200, "SAFETY", streamTerminated],
  [429, "OTHER", streamTerminated],
  [200, "OTHER", "Draft. " + networkChange + " More explanation."],
  [200, "OTHER", "Draft. Error: Authentication failed. Error Code: net::ERR_NETWORK_CHANGED."],
  [200, "OTHER", "Draft. ERR_NETWORK_CHANGED was mentioned. Error Code: net::ERR_FAILED."],
  [200, "OTHER", "Error: Check your connection. Error Code: net::ERR_FAILED."],
  [200, "SAFETY", networkChange],
  [401, "OTHER", networkChange],
  [429, "OTHER", networkChange],
] as const)(
  "ignores unrelated or permanent failures (%s, %s, %s)",
  async (status, reason, text) => {
    const report = vi.fn();
    const stream = withModelRetry(
      async (options) => {
        await options.onResponse?.({ status, headers: {} }, model);
        return googleError(text, reason);
      },
      { maxRetryDelayMs: 1 },
      createAssistantMessageEventStream(),
      isRetryableAssistantError,
      report,
    );
    expect(await stream.result()).toMatchObject({ stopReason: "error", rawStopReason: reason });
    expect(report).not.toHaveBeenCalled();
  },
);

test.each([
  ["diagnostic appended to a sentence", () => googleError("正在准备。" + networkChange)],
  ["connection closed after partial output", () => googleError("Draft. " + connectionClosed)],
  ["stream terminated after partial output", () => googleError("Draft. " + streamTerminated)],
  [
    "stream interruption split across text blocks",
    () =>
      assistantError("Request failed", {
        api: "anthropic-messages",
        content: [
          { type: "text", text: "Draft.\nError: Response stream was inter" },
          { type: "text", text: "rupted." },
        ],
      }),
  ],
  ["gateway connection loss", () => assistantError("Connection lost")],
  ["network diagnostic without a code", () => googleError("Error: socket hang up")],
  [
    "nested transport code",
    () => {
      throw new Error("Request failed", { cause: { code: "UND_ERR_SOCKET" } });
    },
  ],
  ["message", () => assistantError("Gateway: net::ERR_CONNECTION_RESET")],
  ["stop reason", () => assistantError("", { rawStopReason: "ERR_INTERNET_DISCONNECTED" })],
  [
    "split text",
    () =>
      assistantError("Request failed", {
        api: "anthropic-messages",
        content: [
          { type: "text", text: "Error Code: net::ERR_CONNECTION_" },
          { type: "text", text: "TIMED_OUT" },
        ],
      }),
  ],
  [
    "diagnostic split across streamed blocks",
    () =>
      assistantError("Request failed", {
        content: [
          { type: "text", text: "Checking the billing report.\nErr" },
          { type: "text", text: "or: Disconnected. Error Code: net::ERR_CONNECTION_RESET" },
        ],
      }),
  ],
  [
    "bare code",
    () => assistantError("", { content: [{ type: "text", text: "ERR_NAME_NOT_RESOLVED" }] }),
  ],
  [
    "transport message",
    () => {
      throw new Error("net::ERR_NETWORK_CHANGED");
    },
  ],
  [
    "transport code",
    () => {
      throw Object.assign(new Error("Disconnected"), { code: "ERR_CONNECTION_RESET" });
    },
  ],
] as const)("retries a network failure from %s within the configured budget", async (_, fail) => {
  const report = vi.fn();
  let attempts = 0;
  const stream = withModelRetry(
    () => {
      attempts++;
      if (attempts === 1) return fail();
      return assistantError("final failure");
    },
    { maxRetries: 1, maxRetryDelayMs: 1 },
    createAssistantMessageEventStream(),
    isRetryableAssistantError,
    report,
  );
  expect(await stream.result()).toMatchObject({ errorMessage: "final failure" });
  expect(report).toHaveBeenCalledExactlyOnceWith({ attempt: 1, maxRetries: 1 });
});

test.each([
  "Authentication failed: connection closed",
  "Request aborted after a timeout",
  "insufficient_quota",
  "Authentication failed",
  "content_filter",
  "Insufficient balance",
])("a network diagnostic cannot override %s", async (error) => {
  const open = vi.fn(() =>
    assistantError(error, { content: [{ type: "text", text: networkChange }] }),
  );
  const stream = withModelRetry(
    open,
    { maxRetryDelayMs: 1 },
    createAssistantMessageEventStream(),
    isRetryableAssistantError,
  );
  expect(await stream.result()).toMatchObject({ errorMessage: error });
  expect(open).toHaveBeenCalledTimes(1);
});

test("temporary throttling still uses the provider retry policy", async () => {
  const report = vi.fn();
  const stream = withModelRetry(
    async (options) => {
      await options.onResponse?.({ status: 429, headers: { "retry-after": "0" } }, model);
      return assistantError("429 Too many requests");
    },
    { maxRetries: 1 },
    createAssistantMessageEventStream(),
    isRetryableAssistantError,
    report,
  );
  await stream.result();
  expect(report).toHaveBeenCalledExactlyOnceWith({ attempt: 1, maxRetries: 1 });
});

test("a nested cancellation stops retries even after a transient HTTP status", async () => {
  const report = vi.fn();
  const failure = new Error("fetch failed", { cause: { code: "ABORT_ERR" } });
  const stream = withModelRetry(
    async (options) => {
      await options.onResponse?.({ status: 503, headers: {} }, model);
      throw failure;
    },
    { maxRetryDelayMs: 1 },
    createAssistantMessageEventStream(),
    isRetryableAssistantError,
    report,
  );
  await expect(stream.result()).rejects.toBe(failure);
  expect(report).not.toHaveBeenCalled();
});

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
  [503, "Authentication failed: connection closed", "1"],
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

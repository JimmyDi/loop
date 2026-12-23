import { setTimeout as wait } from "node:timers/promises";
import type {
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStream,
  ProviderResponse,
  SimpleStreamOptions,
} from "@earendil-works/pi-ai";

import type { StreamFn } from "@loop/agent";
import { classifyModelFailure, classifyTransportFailure } from "./model-network-error";

export type ModelRetry = { attempt: number; maxRetries: number };

type TerminalEvent = Extract<AssistantMessageEvent, { type: "done" | "error" }>;

const incompleteStream = "Model stream ended without a final response";

const isTransientStatus = (status: number) =>
  status === 408 || status === 429 || (status >= 500 && status <= 599);

const shouldRetry = (
  terminal: TerminalEvent | undefined,
  failure: unknown,
  status: number | undefined,
  isRetryable: (message: AssistantMessage) => boolean,
): boolean => {
  const transientStatus = status !== undefined && isTransientStatus(status);
  if (status !== undefined && status >= 400 && !transientStatus) return false;
  if (!terminal) {
    const kind = classifyTransportFailure(failure);
    if (kind === "permanent") return false;
    return (
      transientStatus ||
      kind === "network" ||
      (failure instanceof Error && failure.message === incompleteStream)
    );
  }
  if (terminal.type !== "error" || terminal.reason !== "error") return false;
  const kind = classifyModelFailure(terminal.error);
  if (kind === "permanent") return false;
  // Only the provider adapter can distinguish throttling from a hard limit on 429.
  return isRetryable(terminal.error) || (status !== 429 && (transientStatus || kind === "network"));
};

const retryAfter = (headers: ProviderResponse["headers"]): number | undefined => {
  const ms = headers["retry-after-ms"];
  if (ms && Number.isFinite(Number(ms)) && Number(ms) >= 0) return Number(ms);

  const value = headers["retry-after"];
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : undefined;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
};

/** Retry one assistant response before its terminal event can reach Agent and schedule tools. */
export const withModelRetry = (
  open: (options: SimpleStreamOptions) => ReturnType<StreamFn>,
  options: SimpleStreamOptions,
  output: AssistantMessageEventStream,
  isRetryable: (message: AssistantMessage) => boolean,
  onRetry?: (retry: ModelRetry) => void,
): AssistantMessageEventStream => {
  const maxRetries = options.maxRetries ?? 5;
  const { signal } = options;
  const run = async function* (): AsyncGenerator<AssistantMessageEvent, AssistantMessage> {
    let started = false;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      let response: ProviderResponse | undefined;
      let terminal: TerminalEvent | undefined;
      let failure: unknown;
      try {
        const source = await open({
          ...options,
          maxRetries: 0,
          onResponse: async (value, model) => {
            await options.onResponse?.(value, model);
            response = value;
          },
        });
        for await (const event of source) {
          signal?.throwIfAborted();
          if (event.type === "done" || event.type === "error") {
            terminal = event;
            break;
          }
          if (event.type === "start") {
            // The session has cleared the draft. Agent still owns a single message lifecycle.
            if (started) continue;
            started = true;
          }
          yield event;
        }
        if (!terminal) throw new Error(incompleteStream);
      } catch (error) {
        failure = error;
      }

      signal?.throwIfAborted();
      const status = response?.status;
      const retryable = shouldRetry(terminal, failure, status, isRetryable);
      const providerDelay =
        response && isTransientStatus(response.status) ? retryAfter(response.headers) : undefined;
      const delayCap = options.maxRetryDelayMs ?? 60_000;
      if (
        attempt >= maxRetries ||
        !retryable ||
        (delayCap > 0 && providerDelay !== undefined && providerDelay > delayCap)
      ) {
        if (!terminal) throw failure;
        yield terminal;
        return terminal.type === "done" ? terminal.message : terminal.error;
      }

      const delay = providerDelay ?? Math.round(500 * 2 ** attempt * (0.9 + Math.random() * 0.2));
      onRetry?.({ attempt: attempt + 1, maxRetries });
      await wait(
        delayCap > 0 ? Math.min(delay, delayCap, 2 ** 31 - 1) : Math.min(delay, 2 ** 31 - 1),
        undefined,
        {
          signal,
        },
      );
    }
  };

  const result = Promise.withResolvers<AssistantMessage>();
  void result.promise.catch(() => {});
  let consuming = false;
  const iterate = async function* () {
    try {
      result.resolve(yield* run());
    } catch (error) {
      result.reject(error);
      throw error;
    } finally {
      result.reject(signal?.reason ?? new Error(incompleteStream));
    }
  };
  const events = iterate();
  return Object.assign(output, {
    result: () => {
      if (!consuming) {
        consuming = true;
        void (async () => {
          for await (const _event of events) {
            // A result-only caller still needs to drain the provider stream.
          }
        })().catch(() => {});
      }
      return result.promise;
    },
    [Symbol.asyncIterator]: () => {
      consuming = true;
      return events;
    },
  });
};

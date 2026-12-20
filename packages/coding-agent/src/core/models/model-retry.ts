import { setTimeout as wait } from "node:timers/promises";
import type {
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStream,
  ProviderResponse,
  SimpleStreamOptions,
} from "@earendil-works/pi-ai";

import type { StreamFn } from "@loop/agent";

export type ModelRetry = { attempt: number; maxRetries: number };

type TerminalEvent = Extract<AssistantMessageEvent, { type: "done" | "error" }>;

const incompleteStream = "Model stream ended without a final response";
const transportFailure =
  /fetch failed|network error|connection (?:error|closed|reset|refused)|socket hang up|timed? out|timeout|stream disconnected|stream ended before|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND/i;

const networkCode =
  /\bERR_(?:NETWORK_CHANGED|CONNECTION_RESET|INTERNET_DISCONNECTED|CONNECTION_TIMED_OUT|NAME_NOT_RESOLVED)\b/i;

const permanentFailure =
  /\b(?:401|403)\b|unauthorized|forbidden|authentication|invalid[ _-]?api[ _-]?key|permission[ _-]?denied|quota|billing|insufficient[ _-]?(?:balance|credits?)|out of budget|safety|content[ _-]?filter|cancelled|canceled|aborted/i;

// A provider may append its diagnostic directly to an unfinished streamed reply.
const hasTrailingNetworkDiagnostic = (text: string): boolean => {
  const start = text.lastIndexOf("Error:");
  if (start <= 0 || !/[.!?。！？\r\n][ \t]*$/.test(text.slice(0, start))) return false;
  const diagnostic = text.slice(start);
  const code = /Error Code:\s*(?:net::)?(ERR_\w+)\.?$/i.exec(diagnostic)?.[1];
  return !!code && networkCode.test(code) && !permanentFailure.test(diagnostic);
};

const hasNetworkFailure = (message: AssistantMessage): boolean => {
  if (message.stopReason !== "error") return false;
  const details = [message.rawStopReason, message.errorMessage].join(" ");
  if (permanentFailure.test(details)) return false;
  if (networkCode.test(details)) return true;

  // Some adapters expose only a generic stop reason and put the diagnostic in text blocks.
  if (message.content.some((part) => part.type === "toolCall")) return false;
  const text = message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("")
    .trim();
  if (hasTrailingNetworkDiagnostic(text)) return true;
  return (
    /^(?:error(?: code)?:\s*|(?:net::)?ERR_)/i.test(text) &&
    networkCode.test(text) &&
    !permanentFailure.test(text)
  );
};

const isTransportFailure = (failure: unknown): boolean => {
  if (!(failure instanceof Error) || failure.name === "AbortError") return false;
  const code = "code" in failure && typeof failure.code === "string" ? failure.code : "";
  return (
    failure.message === incompleteStream ||
    transportFailure.test(failure.message) ||
    (!permanentFailure.test(failure.message) && networkCode.test(code + " " + failure.message))
  );
};

const isTransientStatus = (status: number) =>
  status === 408 || status === 429 || (status >= 500 && status <= 599);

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
      const transientStatus = status !== undefined && isTransientStatus(status);
      const mayRetry = status === undefined || status < 400 || transientStatus;
      const retryable =
        mayRetry &&
        (terminal?.type === "error"
          ? terminal.reason === "error" &&
            (isRetryable(terminal.error) ||
              (!transientStatus && hasNetworkFailure(terminal.error)) ||
              (transientStatus && status !== 429))
          : !terminal && (transientStatus || isTransportFailure(failure)));
      const providerDelay = transientStatus && response ? retryAfter(response.headers) : undefined;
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

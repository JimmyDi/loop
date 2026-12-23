import { setTimeout as delay } from "node:timers/promises";

import type { BrowserTransport } from "./browser-transport";

export const browserObservationBudgetMs = 12_000;
const pollIntervalMs = 200;
const maxPollIntervalMs = 1_000;

const transientErrors = new Set([
  "Browser address is unavailable",
  "Browser page is not ready",
  "Browser operation was interrupted",
  "Browser operation timed out",
  "Desktop browser did not respond",
  "Browser page changed",
]);

const openConfirmationErrors = new Set([
  "WebKit browser timed out",
  "BrowserError: WebKit browser timed out",
  "WebKit navigation timed out",
  "Load request cancelled",
  "The operation was cancelled.",
  "Open this chat in Loop Desktop before opening a website",
  "This chat is not currently bound to the Loop Desktop browser",
  "The desktop browser did not confirm the selected tab",
  "The desktop browser open response was interrupted",
  "The desktop browser did not reply to the open request",
  "The browser tab did not become visible or finish opening the address",
]);

type OpenRequest = Extract<Parameters<BrowserTransport>[0], { operation: "open" }>;

export const openBrowserPage = async (
  transport: BrowserTransport,
  input: OpenRequest,
  signal: AbortSignal,
) => {
  try {
    return await transport(input, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (input.newTab || !(error instanceof Error) || !openConfirmationErrors.has(error.message))
      throw error;

    // Inspect only the active tab owned by this session. Never replay the open request.
    const active = await transport(
      { sessionId: input.sessionId, operation: "inspect" },
      signal,
    ).catch(() => undefined);
    signal.throwIfAborted();
    if (active && typeof active === "object" && "address" in active && active.address === input.url)
      return { opened: input.url };
    throw error;
  }
};

export const observeBrowserPage = async (
  transport: BrowserTransport,
  input: Parameters<BrowserTransport>[0],
  signal: AbortSignal,
  deadline: number,
  onTimeout?: "return",
) => {
  let waitingFor = "a browser response";
  let currentPollIntervalMs = pollIntervalMs;
  let unmetCondition: object | undefined;
  const timedOut = () => new Error("Timed out waiting for the browser page: " + waitingFor);
  const finishTimeout = () => {
    if (onTimeout === "return" && unmetCondition) return unmetCondition;
    throw timedOut();
  };
  while (true) {
    signal.throwIfAborted();
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) return finishTimeout();
    const budget = AbortSignal.timeout(remaining);
    let timedOutInTransport = false;
    const result = await transport(
      { ...input, timeoutMs: remaining },
      AbortSignal.any([signal, budget]),
    ).catch((error: unknown) => {
      signal.throwIfAborted();
      if (budget.aborted || performance.now() >= deadline) {
        timedOutInTransport = true;
        return undefined;
      }
      if (!(error instanceof Error) || !transientErrors.has(error.message)) throw error;
      return { waitingFor: error.message };
    });
    signal.throwIfAborted();
    if (timedOutInTransport) return finishTimeout();
    if (
      !(
        result &&
        typeof result === "object" &&
        "waitingFor" in result &&
        typeof result.waitingFor === "string"
      )
    ) {
      if (budget.aborted || performance.now() >= deadline) return finishTimeout();
      return result;
    }

    const matchingControl = result.waitingFor === "a matching visible control";
    if (matchingControl && input.operation === "find" && input.wait !== true)
      return { controls: [] };
    unmetCondition = undefined;
    if (onTimeout === "return") {
      if (matchingControl && input.operation === "find") {
        unmetCondition = { timedOut: true, waitingFor: result.waitingFor, controls: [] };
      } else if (
        input.operation === "snapshot" &&
        result.waitingFor === "the requested visible text"
      ) {
        unmetCondition = {
          timedOut: true,
          waitingFor: result.waitingFor,
          ...("page" in result && { page: result.page }),
        };
      }
    }
    if (budget.aborted || performance.now() >= deadline) return finishTimeout();
    if (result.waitingFor !== waitingFor) currentPollIntervalMs = pollIntervalMs;
    waitingFor = result.waitingFor;
    const pause = Math.min(currentPollIntervalMs, deadline - performance.now());
    if (pause > 0) await delay(pause, undefined, { signal });
    currentPollIntervalMs = Math.min(currentPollIntervalMs * 2, maxPollIntervalMs);
  }
};

import { setTimeout as delay } from "node:timers/promises";

import type { BrowserTransport } from "./browser-tools";

const waitLimitMs = 5_000;
const pollIntervalMs = 200;

const transientErrors = new Set([
  "Browser address is unavailable",
  "Browser page is not ready",
  "Browser operation was interrupted",
]);

const openConfirmationErrors = new Set([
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
) => {
  const deadline = performance.now() + waitLimitMs;
  let waitingFor: string | undefined;
  while (true) {
    signal.throwIfAborted();
    if (waitingFor !== undefined && performance.now() >= deadline)
      throw new Error("Timed out waiting for the browser page: " + waitingFor);
    const result = await transport(input, signal).catch((error: unknown) => {
      signal.throwIfAborted();
      if (!(error instanceof Error) || !transientErrors.has(error.message)) throw error;
      return { waitingFor: error.message };
    });
    signal.throwIfAborted();
    if (
      !(
        result &&
        typeof result === "object" &&
        "waitingFor" in result &&
        typeof result.waitingFor === "string"
      )
    )
      return result;

    waitingFor = result.waitingFor;
    const remaining = deadline - performance.now();
    if (remaining > 0) await delay(Math.min(pollIntervalMs, remaining), undefined, { signal });
  }
};

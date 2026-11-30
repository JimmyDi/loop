import { expect, test, vi } from "vitest";

import { createBrowserTools } from "./browser-tools";
import type { BrowserTransport } from "./browser-tools";
import type { AgentSession } from "@loop/coding-agent";

const target = { tab: "example", origin: "https://example.com", address: "https://example.com/" };
const ref = "a".repeat(36) + ":0";
const detail = { role: "input", name: "Search", destination: null, fillable: true };

const setup = (outcome: "allowed-once" | "rejected") => {
  const transport = vi.fn<BrowserTransport>(async ({ operation }) => {
    if (operation === "inspect") return target;
    if (operation === "describe") return detail;
    return { performed: operation };
  });
  const requestApproval = vi.fn<AgentSession["requestApproval"]>(async (input) => ({
    outcome,
    resolvedAt: 0,
    request: {
      ...input,
      requestId: "approval",
      sessionId: "chat",
      policy: "ask",
      createdAt: 0,
      expiresAt: null,
    },
  }));
  const tools = createBrowserTools(transport, () => ({
    sessionId: "chat",
    requestApproval,
    state: {
      messages: [],
      isRunning: true,
      hasPendingSave: false,
      outcome: "idle",
      listenerErrors: [],
    },
  }));
  return { transport, requestApproval, tools };
};

test("an authorized fill binds the inspected tab, page, and control", async () => {
  const { transport, requestApproval, tools } = setup("allowed-once");
  const signal = new AbortController().signal;
  await expect(tools[2]!.execute({ ref, value: "demo" }, signal)).resolves.toEqual([
    { type: "text", text: '{"performed":"fill"}' },
  ]);
  expect(requestApproval).toHaveBeenCalledWith(
    expect.objectContaining({
      operation: {
        kind: "browser-use",
        action: "fill",
        origin: target.origin,
        arguments: { value: "demo" },
      },
    }),
    expect.objectContaining({ signal }),
  );
  expect(transport).toHaveBeenLastCalledWith(
    {
      sessionId: "chat",
      operation: "fill",
      expected: { ...target, ...detail },
      reference: ref,
      value: "demo",
    },
    signal,
  );
});

test("denied reads and clicks never execute the browser action", async () => {
  const { transport, tools } = setup("rejected");
  const signal = new AbortController().signal;
  await expect(tools[0]!.execute({}, signal)).rejects.toThrow("not approved");
  await expect(tools[1]!.execute({ ref }, signal)).rejects.toThrow("not approved");
  expect(transport.mock.calls.map(([request]) => request.operation)).toEqual([
    "inspect",
    "inspect",
    "describe",
  ]);
});

import type { AssistantMessage } from "@earendil-works/pi-ai";
import { expect, test } from "vitest";

import { classifyModelFailure, classifyTransportFailure } from "./model-network-error";

const failed = (text: string): AssistantMessage => ({
  role: "assistant",
  api: "anthropic-messages",
  provider: "fixture",
  model: "fixture",
  timestamp: 0,
  stopReason: "error",
  errorMessage: "Request failed",
  content: [{ type: "text", text }],
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});

test.each([
  "ERR_CONNECTION_CLOSED",
  "ERR_CONNECTION_ABORTED",
  "ERR_CONNECTION_REFUSED",
  "ERR_CONNECTION_FAILED",
  "ERR_NETWORK_CHANGED",
  "ERR_ADDRESS_UNREACHABLE",
  "ERR_TIMED_OUT",
  "ERR_DNS_TIMED_OUT",
  "ERR_NAME_RESOLUTION_FAILED",
  "ERR_EMPTY_RESPONSE",
  "ERR_STREAM_PREMATURE_CLOSE",
  "ECONNABORTED",
  "ENETUNREACH",
  "EAI_AGAIN",
  "ECONNRESET",
  "UND_ERR_SOCKET",
  "UND_ERR_BODY_TIMEOUT",
])("recognizes %s consistently across adapters and transport causes", (code) => {
  expect(classifyModelFailure(failed(code))).toBe("network");
  expect(classifyModelFailure(failed("Draft.\nERROR: Disconnected. Error Code: " + code))).toBe(
    "network",
  );
  expect(classifyModelFailure({ ...failed(""), rawStopReason: code })).toBe("network");
  expect(classifyModelFailure({ ...failed(""), errorMessage: "Gateway: " + code })).toBe("network");
  expect(classifyTransportFailure(new Error("Request failed", { cause: { code } }))).toBe(
    "network",
  );
});

test.each([
  "ERR_FAILED",
  "ERR_ABORTED",
  "ERR_BLOCKED_BY_CLIENT",
  "ERR_NETWORK_ACCESS_DENIED",
  "ERR_CERT_AUTHORITY_INVALID",
  "ERR_CONNECTION_CLOSED_EXTRA",
  "NOT_ECONNRESET",
  "UND_ERR_INVALID_ARG",
])("does not infer a transient network failure from %s", (code) => {
  expect(classifyModelFailure(failed("Error: Request failed. Error Code: net::" + code))).not.toBe(
    "network",
  );
  expect(classifyTransportFailure({ code })).not.toBe("network");
});

test("a cancelled or blocked request takes precedence over a nested network error", () => {
  expect(classifyTransportFailure({ name: "AbortError", cause: { code: "ECONNRESET" } })).toBe(
    "permanent",
  );
  expect(
    classifyTransportFailure(
      new Error("fetch failed", { cause: { code: "ERR_CERT_DATE_INVALID" } }),
    ),
  ).toBe("permanent");
  expect(
    classifyModelFailure(failed("Error: Request aborted. Error Code: ERR_CONNECTION_ABORTED")),
  ).toBe("permanent");
});

test("recognizes an explicit timeout even when the message has no code", () => {
  expect(classifyTransportFailure(new DOMException("Expired", "TimeoutError"))).toBe("network");
});

test.each([
  "Server error. Stream terminated",
  "Stream was interrupted.",
  "Response stream closed unexpectedly",
  "Stream ended prematurely",
])("recognizes a stream interruption without a code in %s", (reason) => {
  expect(classifyModelFailure(failed("Error: " + reason))).toBe("network");
  expect(classifyModelFailure({ ...failed(""), rawStopReason: reason })).toBe("network");
  expect(classifyTransportFailure(new Error(reason))).toBe("network");
});

test("stops walking a circular error cause", () => {
  const error = new Error("Unknown failure");
  error.cause = error;
  expect(classifyTransportFailure(error)).toBeUndefined();
});

test("ignores network codes quoted in prose or accompanied by tool calls", () => {
  expect(classifyModelFailure(failed("Example: ECONNRESET"))).toBeUndefined();
  const message = failed("Error: socket hang up");
  message.content.push({ type: "toolCall", id: "fixture", name: "read", arguments: {} });
  expect(classifyModelFailure(message)).toBeUndefined();
});

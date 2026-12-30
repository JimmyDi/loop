import { expect, test } from "vitest";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

import {
  classifyMcpCallFailure,
  McpConnectionError,
  mcpFailureCode,
  McpToolResultError,
} from "./connection-errors";

test("classifies known failures without passing server diagnostics to the UI", () => {
  expect(mcpFailureCode(new UnauthorizedError("synthetic diagnostic"))).toBe(
    "authentication_required",
  );
  expect(mcpFailureCode(new StreamableHTTPError(403, "synthetic diagnostic"))).toBe(
    "authentication_required",
  );
  expect(mcpFailureCode(new McpError(ErrorCode.RequestTimeout, "synthetic diagnostic"))).toBe(
    "connection_timeout",
  );
  expect(mcpFailureCode(Object.assign(new Error("synthetic path"), { code: "ENOENT" }))).toBe(
    "command_not_found",
  );
  expect(mcpFailureCode(new McpConnectionError("missing_environment"))).toBe("missing_environment");
  expect(mcpFailureCode(new Error("synthetic private diagnostic"))).toBe("connection_failed");
});

test("unrecognized structured tool errors never expose server-supplied fields", () => {
  for (const error of [
    null,
    { code: "synthetic private data", stage: "prepare" },
    { code: "output_unwritable", stage: "synthetic private data" },
    {
      code: "media_error",
      stage: "request",
      message: "Path must be inside LOOP_MCP_MEDIA_ARTIFACT_ROOT. private detail",
    },
  ]) {
    const failure = McpToolResultError.fromStructuredContent({ error });
    expect(failure.outcomeUnknown).toBe(true);
    expect(failure.message).toBe(
      "MCP tool reported an error; its external outcome may be unknown. No retry was performed. Check the external state with read-only tools before attempting this operation again.",
    );
  }
});

test("explains a recognized Media shared-asset path rejection", () => {
  const error = McpToolResultError.fromStructuredContent({
    error: {
      code: "media_error",
      stage: "request",
      message: "Path must be inside LOOP_MCP_MEDIA_ARTIFACT_ROOT.",
    },
  });
  expect(error.message).toContain(
    "use the returned imageFileId, questionAudioFileId, or answerAudioFileId",
  );
});

test("distinguishes Graph sign-in before dispatch from a rejected Graph request", () => {
  const signIn = McpToolResultError.fromStructuredContent({
    error: {
      code: "graph_authorization_failed",
      stage: "authorization",
      message: "Synthetic private diagnostic",
    },
  });
  expect(signIn.message).toContain("did not complete before it sent the request");
  const rejected = McpToolResultError.fromStructuredContent({
    error: {
      code: "graph_access_rejected",
      stage: "request",
      message: "Synthetic private diagnostic",
    },
  });
  expect(rejected.message).toContain("Microsoft Graph rejected authorization");
  expect(signIn.outcomeUnknown || rejected.outcomeUnknown).toBe(false);
  expect(signIn.message + rejected.message).not.toContain("private diagnostic");
  const unknown = McpToolResultError.fromStructuredContent({
    error: { code: "graph_authorization_failed", stage: "request" },
  });
  expect(unknown.message).toContain("external outcome may be unknown");
});

test("shows safe Graph read errors while ignoring malformed statuses and remote details", () => {
  const rejected = McpToolResultError.fromStructuredContent({
    error: {
      code: "graph_read_http_error",
      stage: "request",
      status: 404,
      message: "Synthetic private diagnostic",
    },
  });
  expect(rejected.message).toBe(
    "Graph MCP reports that Microsoft Graph rejected the read request (HTTP 404).",
  );
  const malformed = McpToolResultError.fromStructuredContent({
    error: {
      code: "graph_read_invalid_response",
      stage: "response",
      message: "Synthetic private diagnostic",
    },
  });
  expect(malformed.message).toBe(
    "Graph MCP reports that Microsoft Graph returned a response the tool could not read.",
  );
  for (const status of [399, 429.5, 600, "404"]) {
    const unrecognized = McpToolResultError.fromStructuredContent({
      error: { code: "graph_read_http_error", stage: "request", status },
    });
    expect(unrecognized.message).toContain("external outcome may be unknown");
  }
});

test("actionable errors distinguish rejection from uncertain transport failure without exposing diagnostics", () => {
  for (const [error, expected, unknown] of [
    [new McpError(ErrorCode.InvalidParams, "synthetic diagnostic"), "arguments", false],
    [new StreamableHTTPError(429, "synthetic diagnostic"), "rate limit", false],
    [new UnauthorizedError("synthetic diagnostic"), "authentication", false],
    [new McpError(ErrorCode.RequestTimeout, "synthetic diagnostic"), "timed out", true],
    [new StreamableHTTPError(404, "synthetic diagnostic"), "unknown", true],
    [new StreamableHTTPError(503, "synthetic diagnostic"), "unknown", true],
  ] as const) {
    const failure = classifyMcpCallFailure(error, false);
    expect(failure.message).toContain(expected);
    expect(failure.message).not.toContain("synthetic diagnostic");
    expect(failure.outcomeUnknown).toBe(unknown);
  }
  const authentication = classifyMcpCallFailure(
    new StreamableHTTPError(403, "synthetic diagnostic"),
    true,
  );
  expect(authentication.message).toContain("authorization");
});

test("a 404 with an established MCP session triggers reinitialization without claiming non-execution", () => {
  const error = new StreamableHTTPError(404, "synthetic");
  expect(mcpFailureCode(error, true)).toBe("connection_closed");
  expect(mcpFailureCode(error, false)).toBe("connection_failed");
  expect(classifyMcpCallFailure(error, false).outcomeUnknown).toBe(true);
});

import { expect, test } from "vitest";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

import { McpConnectionError, mcpFailureCode, McpToolResultError } from "./connection-errors";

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
    expect(McpToolResultError.fromStructuredContent({ error }).message).toBe(
      "MCP tool reported an error; its external outcome may be unknown. No retry was performed.",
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

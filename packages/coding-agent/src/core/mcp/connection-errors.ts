import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

import type { McpFailureCode } from "./types";

/** Only stable codes cross the management boundary; never include server diagnostics. */
export class McpConnectionError extends Error {
  constructor(readonly code: McpFailureCode) {
    super(code);
  }
}

export const mcpFailureCode = (error: unknown): McpFailureCode => {
  if (error instanceof McpConnectionError) return error.code;
  if (error instanceof UnauthorizedError) return "authentication_required";
  if (error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403))
    return "authentication_required";
  if (error instanceof McpError && error.code === ErrorCode.RequestTimeout)
    return "connection_timeout";
  if (error instanceof Error && "code" in error && error.code === "ENOENT")
    return "command_not_found";
  return "connection_failed";
};

/** Translate only recognized structured failures into Loop-authored diagnostics. */
export class McpToolResultError extends Error {
  static fromStructuredContent(content: Record<string, unknown> | undefined) {
    const error = content?.error;
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "output_unwritable" &&
      "stage" in error &&
      error.stage === "prepare"
    ) {
      return new McpToolResultError(
        "MCP tool reported output_unwritable (prepare). Check that outputDirectory is writable and inside the configured shared artifact root, or omit it to use the tool's default output location. No retry was performed.",
      );
    }
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "media_error" &&
      "stage" in error &&
      error.stage === "request" &&
      "message" in error &&
      error.message === "Path must be inside LOOP_MCP_MEDIA_ARTIFACT_ROOT."
    ) {
      return new McpToolResultError(
        "MCP rejected a local Media asset path outside the configured shared artifact root. For assets generated in Media scratch storage, use the returned imageFileId, questionAudioFileId, or answerAudioFileId in place of the corresponding Path fields. No retry was performed.",
      );
    }
    return new McpToolResultError(
      "MCP tool reported an error; its external outcome may be unknown. No retry was performed.",
    );
  }
}

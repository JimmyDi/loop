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

export const mcpFailureCode = (error: unknown, hasSession = false): McpFailureCode => {
  if (hasSession && error instanceof StreamableHTTPError && error.code === 404)
    return "connection_closed";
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
  constructor(
    message: string,
    readonly outcomeUnknown = false,
    readonly retryable = outcomeUnknown,
  ) {
    super(message);
  }

  static unknown(message: string) {
    return new McpToolResultError(
      message +
        " No retry was performed. Check the external state with read-only tools before attempting this operation again.",
      true,
    );
  }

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
    if (error && typeof error === "object" && "code" in error && "stage" in error) {
      if (error.code === "graph_authorization_failed" && error.stage === "authorization") {
        return new McpToolResultError(
          "Graph MCP reports that Microsoft sign-in or consent did not complete before it sent the request. Complete browser authorization and try again.",
        );
      }
      if (error.code === "graph_access_rejected" && error.stage === "request") {
        return new McpToolResultError(
          "Graph MCP reports that Microsoft Graph rejected authorization. Check the signed-in account and the delegated permission for this tool. No retry was performed by Loop.",
        );
      }
      if (
        error.code === "graph_read_http_error" &&
        error.stage === "request" &&
        "status" in error &&
        typeof error.status === "number" &&
        Number.isInteger(error.status) &&
        error.status >= 400 &&
        error.status <= 599
      ) {
        return new McpToolResultError(
          "Graph MCP reports that Microsoft Graph rejected the read request (HTTP " +
            error.status +
            ").",
          false,
          error.status === 429 || error.status >= 500,
        );
      }
      if (error.code === "graph_read_invalid_response" && error.stage === "response") {
        return new McpToolResultError(
          "Graph MCP reports that Microsoft Graph returned a response the tool could not read.",
        );
      }
    }
    return McpToolResultError.unknown(
      "MCP tool reported an error; its external outcome may be unknown.",
    );
  }
}

/** Do not propagate arbitrary provider diagnostics or replay an ambiguous dispatch. */
export const classifyMcpCallFailure = (
  error: unknown,
  interrupted: boolean,
): McpToolResultError => {
  if (error instanceof McpToolResultError) return error;
  const code = mcpFailureCode(error);
  if (code === "authentication_required")
    return new McpToolResultError(
      "MCP authentication or authorization required. Check access before continuing.",
    );
  if (interrupted) return McpToolResultError.unknown("MCP tool call was interrupted.");
  if (error instanceof McpError && error.code === ErrorCode.InvalidParams)
    return new McpToolResultError(
      "MCP rejected the arguments. Check the tool schema and correct the input.",
    );
  if (error instanceof StreamableHTTPError && error.code === 429)
    return new McpToolResultError(
      "MCP rate limit reached. Wait before making more requests.",
      false,
      true,
    );
  return McpToolResultError.unknown(
    code === "connection_timeout"
      ? "MCP tool timed out. Shorten the wait or check status before retrying."
      : "MCP tool failed or was interrupted; its external outcome may be unknown.",
  );
};

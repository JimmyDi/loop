export const DEFAULT_MCP_TOOL_TIMEOUT_SECONDS = 60;
export const MAX_MCP_TOOL_TIMEOUT_SECONDS = 1_860;
export const MAX_MCP_TOOLS = 500;

export const mcpToolTimeoutMs = ({ toolTimeoutSeconds }: McpServerConfig) =>
  (toolTimeoutSeconds ?? DEFAULT_MCP_TOOL_TIMEOUT_SECONDS) * 1000;

export type McpValue = { key: string; value: string; saved?: boolean };

export type McpServerConfig = {
  id: string;
  name: string;
  enabled: boolean;
  toolTimeoutSeconds?: number;
  /** Exact names independently verified by the host. Never inferred from catalog hints. */
  trustedReadOnlyTools?: string[];
} & (
  | {
      transport: "stdio";
      command: string;
      args: string[];
      env: McpValue[];
      envVars: string[];
      cwd: string;
    }
  | {
      transport: "http";
      url: string;
      bearerTokenEnv: string;
      headers: McpValue[];
      envHeaders: McpValue[];
    }
);

export type McpStatus = "disabled" | "queued" | "connecting" | "refreshing" | "ready" | "error";

export type McpFailureCode =
  | "connection_failed"
  | "missing_environment"
  | "command_not_found"
  | "authentication_required"
  | "connection_timeout"
  | "connection_closed"
  | "invalid_catalog"
  | "refresh_failed";

export type McpToolDetails = {
  name: string;
  description?: string;
  declaresWrite?: true;
  parameters: {
    name: string;
    description?: string;
    types: string[];
    required: boolean;
  }[];
};

/** Literal environment/header values are write-only in management snapshots. */
export type McpServerView = McpServerConfig & {
  status: McpStatus;
  toolCount: number;
  toolNames: string[];
  toolDetails?: McpToolDetails[];
  error?: McpFailureCode;
};

export class McpConfigError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

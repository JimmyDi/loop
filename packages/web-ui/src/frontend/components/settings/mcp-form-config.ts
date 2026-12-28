import type { McpServerConfig, McpValue } from "../../../shared/mcp";

export const mcpFormConfig = (
  value: McpServerConfig,
  name: string,
  timeout: string,
  reads: string[],
): McpServerConfig => {
  const filledRows = (rows: McpValue[]) => rows.filter((row) => row.key || row.value || row.saved);
  const common = {
    id: value.id,
    name: name.trim(),
    enabled: value.enabled,
    ...(reads.length ? { trustedReadOnlyTools: reads } : {}),
    ...(timeout ? { toolTimeoutSeconds: Number(timeout) } : {}),
  };
  return value.transport === "stdio"
    ? {
        ...common,
        transport: value.transport,
        command: value.command,
        args: value.args,
        env: filledRows(value.env),
        envVars: value.envVars.filter(Boolean),
        cwd: value.cwd,
      }
    : {
        ...common,
        transport: value.transport,
        url: value.url,
        bearerTokenEnv: value.bearerTokenEnv,
        headers: filledRows(value.headers),
        envHeaders: filledRows(value.envHeaders),
      };
};

import { createHash } from "node:crypto";
import type { AgentTool } from "@loop/agent";

import type { PermissionTool } from "../approvals/tool-approvals";
import { classifyMcpCallFailure } from "./connection-errors";
import type { McpConnection } from "./connection";
import { declaresWrite, describeMcpHints } from "./tool-details";
import { mcpToolTimeoutMs, type McpServerConfig } from "./types";

export type McpTool = PermissionTool & {
  mcp: { serverId: string; toolName: string; declaresWrite: boolean };
};

const checkWaitBudget = (waitMs: unknown, timeoutMs: number, deadline?: number) => {
  if (typeof waitMs !== "number" || waitMs <= 0 || deadline === undefined) return;
  const required = waitMs + Math.min(1000, waitMs * 0.1);
  if (required >= timeoutMs)
    throw new Error(
      "MCP call not dispatched. Shorten waitMs to leave room for transport before the MCP call deadline.",
    );
  if (required >= deadline - performance.now())
    throw new Error(
      "MCP call not dispatched. Too little script time remains for waitMs. Use a new script with enough time for this wait and reuse the existing job ID. Do not repeat earlier submissions.",
    );
};

export const createMcpTools = (
  config: McpServerConfig,
  initial: McpConnection,
  catalog: AbortSignal,
  current: () => boolean,
  workspaceRoot: string,
  replacement?: (
    tool: McpConnection["tools"][number],
  ) => { connection: McpConnection; lifetime: AbortSignal } | undefined,
): McpTool[] => {
  if (!config.enabled) return [];

  const timeoutMs = mcpToolTimeoutMs(config);
  return initial.tools.map((tool) => {
    const hash = createHash("sha256")
      .update(config.id + "/" + tool.name)
      .digest("hex")
      .slice(0, 16);
    const name =
      "mcp_" +
      config.id.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 20) +
      "_" +
      tool.name.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 20) +
      "_" +
      hash;
    return {
      name,
      mcp: { serverId: config.id, toolName: tool.name, declaresWrite: declaresWrite(tool) },
      displayName: config.name + " · " + tool.name,
      description:
        "MCP server: " +
        config.name +
        ". Tool: " +
        tool.name +
        ". Call deadline: " +
        timeoutMs +
        " ms. Leave time for transport when polling. " +
        describeMcpHints(tool) +
        (tool.description ?? ""),
      parameters: structuredClone(tool.inputSchema) as AgentTool["parameters"],
      execute: async (args, signal, approval) => {
        signal.throwIfAborted();
        const recovered = catalog.aborted ? replacement?.(tool) : undefined;
        const lifetime = recovered?.lifetime ?? catalog;
        const connection = recovered?.connection ?? initial;
        const combined = AbortSignal.any([signal, lifetime]);
        combined.throwIfAborted();
        if ((!recovered && !current()) || !approval)
          throw new Error("MCP tool is no longer available");
        checkWaitBudget(args.waitMs, timeoutMs, approval.scriptDeadline);
        const decision = await approval.request(
          {
            kind: "mcp-tool",
            workspaceRoot,
            arguments: approval.arguments,
            serverName: config.name,
            transport: config.transport,
            toolName: tool.name,
          },
          "Call " + tool.name + " on MCP server " + config.name,
          combined,
          {
            mcp: {
              lifetime,
              toolKey: tool.name,
            },
          },
        );
        combined.throwIfAborted();
        if (decision.outcome !== "allowed-once" && decision.outcome !== "allowed-session")
          throw new Error("MCP tool approval was not granted");
        if (!recovered && !current())
          throw new Error("MCP configuration changed; call was not dispatched");
        checkWaitBudget(args.waitMs, timeoutMs, approval.scriptDeadline);
        try {
          return await connection.call(tool.name, structuredClone(args), combined);
        } catch (error) {
          throw classifyMcpCallFailure(error, combined.aborted);
        }
      },
    };
  });
};

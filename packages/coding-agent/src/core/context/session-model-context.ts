import { planningPrompt } from "../planning-prompt";
import type { Api, Model } from "@earendil-works/pi-ai";

import type { AgentTool } from "@loop/agent";

import type { McpRecoveryProgress } from "../mcp/mcp-recovery";
import type { SessionOptions } from "../types/session";
import type { PermissionPreset } from "../permissions/types";
import { buildPermissionContext } from "../permissions/permission-context";
import { renderSystemPromptSection } from "../system-prompt";
import { buildCapabilityPrompt } from "../capability-prompt";
import { knowledgeTools } from "../knowledge/tools";
import { createSkillTool } from "../skills/skill-tool";
import { createCodemodeTool } from "../codemode/tool";
import { isBuiltinReadTool } from "../tools/read";

import { createUserInputTool } from "../user-input/user-input-tool";

/** Snapshot ready capabilities without waiting for discovery or executing tools. */
export const buildSessionModelContext = (
  options: SessionOptions,
  model: Model<Api>,
  permissionPreset?: PermissionPreset,
  notify?: (progress: McpRecoveryProgress) => void,
): { systemPrompt: string; tools: AgentTool[] } => {
  const cwd = options.sessionManager.getCwd();
  const planning = options.planner?.state ??
    options.sessionManager.getHeader().planning ?? { mode: "execute" as const, plans: [] };
  const mcp = planning.mode === "plan" ? undefined : options.mcpManager?.snapshot(cwd);
  if (options.tools.some((tool) => tool.name === "request_user_input"))
    throw new Error("The request_user_input tool name is reserved");
  const ordinaryTools = [
    createUserInputTool(options.userInputService),
    ...(planning.mode === "plan" ? (options.planner?.tools() ?? []) : options.tools),
    ...(options.knowledge ? knowledgeTools(options.knowledge, options.onKnowledgeSearch) : []),
    ...(options.skillManager ? [createSkillTool(options.skillManager, cwd)] : []),
  ].map((tool) =>
    !isBuiltinReadTool(tool) || model.input.includes("image")
      ? tool
      : {
          ...tool,
          execute: async (args: Record<string, unknown>, signal: AbortSignal) => {
            const result = await tool.execute(args, signal);
            if (result.some((part) => part.type === "image"))
              throw new Error("The current model does not support visual input for images");
            return result;
          },
        },
  );
  const scriptTools = planning.mode === "plan" ? [] : (options.codemodeTools ?? []);
  const hasCodemode = Boolean(scriptTools.length || mcp?.tools.length);
  if (hasCodemode && ordinaryTools.some((tool) => tool.name === "codemode"))
    throw new Error("The codemode tool name is reserved while script-only tools are available");
  const tools = hasCodemode
    ? [
        ...ordinaryTools,
        createCodemodeTool(
          [
            ...ordinaryTools.filter((tool) => tool.name !== "request_user_input"),
            ...scriptTools,
            ...(mcp?.tools ?? []),
          ],
          mcp?.servers ?? [],
          scriptTools,
          { resolve: options.mcpManager?.recovery, notify },
        ),
      ]
    : ordinaryTools;
  const permission = buildPermissionContext(
    planning.mode === "plan" ? "read-only" : permissionPreset,
    cwd,
  );
  const modePrompt = planningPrompt(planning);
  const systemPrompt =
    buildCapabilityPrompt({
      systemPrompt: options.systemPrompt,
      tools,
      skills: options.skillManager?.view(cwd).skills,
      mcpServers: mcp?.servers,
      contextWindow: model.contextWindow,
    }) +
    (modePrompt ? "\n\n" + renderSystemPromptSection("mode", modePrompt) : "") +
    (permission ? "\n\n" + renderSystemPromptSection("permissions", permission) : "");

  return { systemPrompt, tools };
};

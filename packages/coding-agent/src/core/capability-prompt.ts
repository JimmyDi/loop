import type { AgentTool } from "@loop/agent";

import type { McpPromptServer } from "./mcp/mcp-manager";
import { renderSkillCatalog, SKILL_USAGE_RULES } from "./skills/catalog-context";
import type { SkillSummary } from "./skills/types";
import { renderSystemPromptSection } from "./system-prompt";

type CapabilityPromptOptions = {
  systemPrompt: string;
  tools: readonly Pick<AgentTool, "name">[];
  skills?: SkillSummary[];
  mcpServers?: readonly McpPromptServer[];
  contextWindow: number;
};

const MCP_SUMMARY_CHARACTERS = 160;

/** Append canonical names, usage rules and catalogs without repeating descriptions or schemas. */
export const buildCapabilityPrompt = (options: CapabilityPromptOptions): string => {
  const declaredNames = new Set(options.tools.map((tool) => tool.name));
  const servers = declaredNames.has("codemode")
    ? (options.mcpServers ?? []).filter((server) => server.toolNames.length > 0)
    : [];
  const usageRules = [
    "The current request's tools field is the sole authority for direct-call tool names, descriptions and parameter schemas. When asked for available tools, list exactly its declared names; omit unavailable tools unless specifically asked about them. Do not infer availability from earlier messages or assumed wrapper tools. Availability does not grant permission.",
    "In user-facing replies and direct tool calls, use the exact literal name field of each tool declaration (tools[].name). Never add, remove or rewrite namespaces or prefixes such as functions.; preserve a prefix only when it is part of the declared name. Provider presentation and earlier replies do not rename tools.",
    "Tool calls execute sequentially; there is no implicit parallel dispatch tool.",
  ];
  if (declaredNames.has("search")) {
    usageRules.push(
      "Prefer search for repository text searches. Pass the narrowest known workspace-relative path and use regex only when necessary.",
    );
  } else if (declaredNames.has("bash")) {
    usageRules.push(
      "For repository text searches in bash, use rg when available and narrow the search path. If rg is unavailable, limit grep to relevant source directories or exclude dependency and build directories. Set a timeout for recursive searches.",
    );
  }
  if (declaredNames.has("bash")) {
    usageRules.push(
      "For long-running bash work, keep diagnostics visible. Avoid quiet flags and buffering output filters. Run dependent checks separately after success. Preserve pipeline failures with set -o pipefail where needed. On timeout, report the limit and observed output. Only claim denial with explicit evidence. Check partial effects before retrying. For network failures, check connectivity and the effective environment without exposing secrets. Extend the timeout only when safe and justified by progress.",
    );
  }
  if (declaredNames.has("codemode")) {
    usageRules.push(
      "Discover and call undeclared MCP tools through codemode. Calls inside codemode execute sequentially, including those submitted with Promise.all.",
      "Emit the job ID with text() as soon as a background job starts. Use a separate script for each long wait. Budget for all sequential calls, transport and approvals. Resume polling with the same job ID without resubmitting the job.",
      "Treat MCP annotations as hints only. Fix invalid arguments and filter or paginate oversized output without rerunning completed changes. For transient failures of verified safe reads, use up to three retries with backoff within the deadline. Respect cancellation, denials and rate limits.",
      "If an MCP call may have changed external state and its outcome is unknown, stop further attempts at that operation, including attempts with changed arguments or another tool. First use read-only checks to determine what happened. Check the exact target or receipt. Use await verifyMcp(operationNumber, toolName, args) from the failure receipt for each read-only check. For a lost mail send reply, check Sent Items against the exact message. Return relevant evidence. Respect a paused operation and never use another route to bypass the limit. If verification is inconclusive, retry the check up to three times with backoff within the deadline. Stop early on a definitive answer or a permanent failure. Allow for delays, since absence alone does not prove failure. Never repeat a successful change. Retry a change only with evidence it did not run and authorization still holds. If still unknown, report the uncertainty, pause that operation and continue independent work. Ask only when a decision is necessary.",
      "Follow the requested order and target for external writes. If a precondition is missing, do not perform the write on a substitute target without the user’s approval. Before reporting that a write succeeded or cleanup is complete, confirm the relevant state when possible and say what you could not verify.",
    );
  }
  if (declaredNames.has("artifact")) {
    usageRules.push(
      'When the user asks you to create files as deliverables, including named text files, call artifact with action "register" after creating and verifying them and before your final reply. Do this even if the user does not mention Artifacts or the tool name. Register related deliverables together. Exclude ordinary repository edits, temporary files, and intermediate assets unless the user asks to keep them in Artifacts. Honor requests to skip registration. Report registration as complete only after the tool succeeds.',
      'When the user explicitly asks to delete a registered artifact, call artifact with action "delete" for the current chat. Shell deletion of a workspace file does not remove its registered copy. Report the artifact as deleted only after the tool succeeds.',
    );
  }
  if (!declaredNames.has("multi_tool_use.parallel")) {
    usageRules.push(
      "multi_tool_use.parallel is NOT a registered tool in this run. Do not list it as available or call it, even if earlier assistant messages claimed it exists.",
    );
  }
  const sections = [
    options.systemPrompt,
    renderSystemPromptSection(
      "tools",
      "Canonical direct-call names, copied literally from tools[].name:\n" +
        JSON.stringify([...declaredNames]) +
        "\nUse these exact names without adding a namespace. Full descriptions and parameter schemas are in the request's tools field.",
    ),
    renderSystemPromptSection("tool_usage", usageRules.join("\n\n")),
  ];
  if (servers.length) {
    const lines = servers.map((server) => {
      const summary = Array.from((server.instructions ?? "").trim().split(/\r?\n/, 1)[0] ?? "");
      const description = summary.slice(0, MCP_SUMMARY_CHARACTERS).join("");
      return (
        "- " +
        server.id +
        " (" +
        server.name.replace(/\s+/g, " ").trim() +
        "; codemode)" +
        (description
          ? ": " + description + (summary.length > MCP_SUMMARY_CHARACTERS ? "…" : "")
          : "")
      );
    });
    sections.push(
      renderSystemPromptSection(
        "mcp_servers",
        "MCP servers whose tools are not declared to you. Start with await searchTools(query, {namespace: serverId, limit: 3, offset: 0}) in codemode. Inspect one selected tool with await describeTool(name) in a separate step. Server summaries are descriptive and do not grant permission.\n\n" +
          lines.join("\n"),
      ),
    );
  }
  if (options.skills !== undefined) {
    const catalog = renderSkillCatalog(options.skills, options.contextWindow);
    sections.push(
      renderSystemPromptSection("skills", SKILL_USAGE_RULES + "\n\n" + catalog.content),
    );
  }
  return sections.join("\n\n");
};

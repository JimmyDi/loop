import type { SessionPlanning } from "../planning-types";
import type { SessionPlanner } from "../planning";
import type { Api, AssistantMessage, Message, Model } from "@earendil-works/pi-ai";
import type { TraceRecorder } from "@loop/telemetry";

import type { AgentEvent, AgentTool } from "@loop/agent";
import type { ModelRetry } from "../models/model-retry";
import type { ModelRuntime } from "../model-runtime";
import type { QueuedMessage } from "../message-queue";
import type { SessionManager } from "../session-manager";
import type { ModelEffort } from "../models/model-effort";
import type { SessionTitle, SessionTitleOptions } from "../titles/types";
import type { PermissionPolicy } from "../permissions/policy";
import type { PermissionPreset } from "../permissions/types";
import type { ApprovalEvent, ApprovalRequest } from "../approvals/types";

import type { PromptTiming } from "../prompt-timing";
import type { ContextBudget } from "../context-budget";
import type { McpRecoveryProgress } from "../mcp/mcp-recovery";
import type { McpManager } from "../mcp/mcp-manager";
import type { KnowledgeSearchMetrics } from "../knowledge/tools";
import type { KnowledgeManager } from "../knowledge/manager";
import type { SkillManager } from "../skills/skill-manager";
import type { LoadedSkill } from "../skills/types";
import type { CompactionCheckpoint } from "../context/compaction-checkpoint";

import type { UserInputEvent, UserInputRequest } from "../user-input/types";
import type { UserInputService } from "../user-input/user-input-service";

export type SessionEvent =
  | (AgentEvent & { toolDisplayName?: string })
  | ApprovalEvent
  | UserInputEvent
  | { type: "planning_changed"; planning: SessionPlanning }
  | { type: "agent_settled" }
  | { type: "queue_changed" }
  | { type: "prompt_timing"; timing: PromptTiming }
  | { type: "mcp_recovery"; recovery: McpRecoveryProgress }
  | ({ type: "model_retry"; timing?: PromptTiming } & ModelRetry)
  | { type: "context_budget"; budget: ContextBudget }
  | { type: "compaction_start"; startedAt: number; historyMessageCount: number }
  | {
      type: "compaction_end";
      warning?: SessionState["compactionWarning"];
      checkpoint?: Pick<
        CompactionCheckpoint,
        "id" | "firstKeptMessageIndex" | "toolBatchEndIndex" | "historyMessageCount" | "timestamp"
      >;
      error?: string;
    }
  | { type: "skills_loaded"; userTurn: number; skills: LoadedSkill[] }
  | { type: "permission_changed"; permissionPreset: PermissionPreset }
  | { type: "session_title"; title: SessionTitle; error?: string };

export type SessionEventListener = (event: SessionEvent) => void | Promise<void>;

export type SessionState = {
  planning?: SessionPlanning;
  messages: Message[];
  queue?: QueuedMessage[];
  canResume?: boolean;
  draft?: AssistantMessage;
  modelRetry?: ModelRetry;
  mcpRecovery?: McpRecoveryProgress;
  isRunning: boolean;
  hasPendingSave: boolean;
  unread?: boolean;
  outcome: "idle" | "success" | "error" | "cancelled";
  error?: string;
  listenerErrors: string[];
  title?: SessionTitle;
  titleError?: string;
  promptTimings?: PromptTiming[];
  contextBudget?: ContextBudget;
  /** Whether the local retention planner can summarize older turns or completed tool batches. */
  compactionAvailable?: boolean;
  /** Transient automatic-compaction activity; the prompt remains running. */
  activeCompaction?: { startedAt: number; historyMessageCount: number };
  /** Nonfatal automatic compaction failure while the current request still fits. */
  compactionWarning?: "timeout" | ContextBudget["compactionFailure"];
  compaction?: Pick<
    CompactionCheckpoint,
    | "id"
    | "firstKeptMessageIndex"
    | "toolBatchEndIndex"
    | "historyMessageCount"
    | "timestamp"
    | "local"
  >;
  permissionPreset?: PermissionPreset;
  pendingApprovals?: ApprovalRequest[];
  pendingUserInputs?: UserInputRequest[];
  skillLoads?: Array<{ userTurn: number; skills: LoadedSkill[] }>;
};

export type SessionOptions = {
  analyticsSurface?: "cli" | "web" | "desktop";
  /** Internal session-owned question bridge. */
  userInputService?: UserInputService;
  planner?: SessionPlanner;
  model: Model<Api>;
  modelRuntime: ModelRuntime;
  sessionManager: SessionManager;
  systemPrompt: string;
  tools: AgentTool[];
  codemodeTools?: readonly AgentTool[];
  mcpManager?: McpManager;
  knowledge?: KnowledgeManager;
  onKnowledgeSearch?: (metrics: KnowledgeSearchMetrics) => void;
  skillManager?: SkillManager;
  ownsSkillManager?: boolean;
  maxTurns?: number;
  /** Per-request caller output cap; native reasoning adjustments are reserved separately. */
  maxTokens?: number;
  effort?: ModelEffort;
  title?: SessionTitleOptions;
  permissionPolicy?: PermissionPolicy;
  traceRecorder?: TraceRecorder;
};

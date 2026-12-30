import type { AgentSession } from "@loop/coding-agent";
import type { ArtifactGroup } from "../shared/artifacts";

import type {
  ModelChoice,
  ModelSelection,
  PermissionPreset,
  Project,
  SessionSummary,
} from "../shared/protocol";

export type SessionPort = Pick<
  AgentSession,
  | "sessionId"
  | "sessionManager"
  | "state"
  | "model"
  | "effort"
  | "subscribe"
  | "prompt"
  | "abort"
  | "flush"
  | "setModel"
  | "dispose"
  | "renameTitle"
  | "refreshTitle"
  | "cancelTitle"
  | "setPermissionPreset"
  | "registerApprovalHandler"
  | "respondToApproval"
> &
  Partial<
    Pick<
      AgentSession,
      | "setMode"
      | "executePlan"
      | "skipPlan"
      | "registerUserInputHandler"
      | "respondToUserInput"
      | "validateSkillSelection"
      | "compact"
      | "enqueue"
      | "editQueued"
      | "beginQueuedEdit"
      | "cancelQueuedEdit"
      | "deleteQueued"
      | "moveQueued"
      | "steerQueued"
      | "resume"
      | "flushTrace"
    >
  >;

export type LoopBridge = {
  agentDir?: string;
  standaloneProject?(): Promise<Project>;
  models(): Promise<ModelChoice[]>;
  list(project: Project, filter?: "pinned" | "pinned-or-unread"): Promise<SessionSummary[]>;
  artifacts?(project: Project): Promise<ArtifactGroup[]>;
  archive(project: Project, ids: string[], archived: boolean): Promise<void>;
  deleteSessions(project: Project, ids: string[], archivedOnly: boolean): Promise<void>;
  load(project: Project, id?: string, permission?: PermissionPreset): Promise<SessionPort>;
  setModel(session: SessionPort, choice: ModelSelection): Promise<void>;
};

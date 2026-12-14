import type { SessionPlanning } from "../planning-types";
import type { SessionArtifact } from "../artifacts/session-artifacts";
import type { Message } from "@earendil-works/pi-ai";
import type { ModelEffort } from "../models/model-effort";
import type { SessionTitle } from "../titles/types";
import type { PermissionPreset } from "../permissions/types";
import type { RuntimeContextSnapshot } from "../runtime-context";
import type { CompactionCheckpoint } from "../context/compaction-checkpoint";
import type { SystemPromptCheckpoint } from "../context/system-prompt-state";

import type { PromptTiming } from "../prompt-timing";

export type ModelSelection = { provider: string; id: string; effort?: ModelEffort };

export type SessionHeader = {
  format: "loop-session";
  version: 2;
  id: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
  unread?: boolean;
  pinnedAt?: string;
  bookmarks?: number[];
  model?: ModelSelection;
  title?: SessionTitle;
  permissionPreset: PermissionPreset;
  planning?: SessionPlanning;
  artifacts?: SessionArtifact[];
  runtimeContexts?: RuntimeContextSnapshot[];
  compactions?: CompactionCheckpoint[];
  systemPromptCheckpoints?: SystemPromptCheckpoint[];
  promptTimings?: PromptTiming[];
};

export type SessionData = { header: SessionHeader; messages: Message[] };

export type SessionInfo = SessionHeader & {
  path: string;
  messageCount: number;
  userMessageCount: number;
};

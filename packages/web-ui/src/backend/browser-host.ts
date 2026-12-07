import type {
  BrowserControlCommand,
  BrowserSettings,
  BrowserSettingsSnapshot,
} from "../shared/browser-settings";
import type { BrowserTransport } from "./browser-transport";

export type BrowserSelection = {
  execute: BrowserTransport;
  signal?: AbortSignal;
  resumeAddress?: string;
};

export type BrowserToolSession = Pick<AgentSession, "sessionId" | "state"> & {
  model: Pick<AgentSession["model"], "input">;
};

export type BrowserHost = {
  select(
    request: Parameters<BrowserTransport>[0] & { requireWebView?: true },
    signal: AbortSignal,
  ): Promise<BrowserSelection>;
  taskStarted(id: string, workspaceId: string | null, prompt?: string, messageIndex?: number): void;
  taskSettled(id: string): void;
  snapshot(): BrowserSettingsSnapshot;
  configure(settings: BrowserSettings): Promise<void>;
  closeSession(id: string, logout?: boolean): Promise<void>;
  control(id: string, command: BrowserControlCommand): Promise<unknown>;
  shutdown(): Promise<void>;
};
import type { AgentSession } from "@loop/coding-agent";

import type { AgentSession } from "@loop/coding-agent";

import type {
  BrowserControlCommand,
  BrowserSettings,
  BrowserSettingsSnapshot,
  SandboxDesktopStatus,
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

export type SandboxDesktopStreamTarget = {
  upstreamUrl: string;
  authPayload: Record<string, string>;
};

export type SandboxDesktopHost = {
  resize?(
    sessionId: string,
    width: number,
    height: number,
    theme?: "light" | "dark",
  ): Promise<"applied" | "busy" | "unavailable">;
  status(sessionId: string): Promise<SandboxDesktopStatus | null>;
  takeControl(sessionId: string): Promise<SandboxDesktopStatus>;
  releaseControl(sessionId: string): Promise<SandboxDesktopStatus>;
  proxyAsset(
    sessionId: string,
    assetPath: string,
  ): Promise<{ status: number; contentType: string; body: Uint8Array }>;
  openStream(sessionId: string, mode: "watch" | "control"): Promise<SandboxDesktopStreamTarget>;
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
  sandboxDesktop?: SandboxDesktopHost;
  shutdown(): Promise<void>;
};

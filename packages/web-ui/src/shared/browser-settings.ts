export type BrowserMode = "webview" | "headless" | "sandbox";

export type SandboxBrowserConfig = {
  url: string;
  token?: string;
  hasToken?: boolean;
};

export type BrowserSettings = {
  mode: BrowserMode;
  autoSwitch: boolean;
  sandbox?: SandboxBrowserConfig;
};

export type BrowserSwitchReason = "locked" | "hidden" | "unavailable";

export type BrowserSessionTab = { id: string; site?: string };

export type BrowserEngine = "headless" | "sandbox";

export type SandboxDesktopController = "none" | "agent" | "human";

export type SandboxDesktopStatus = {
  sessionId: string;
  sandboxId: string;
  state: "starting" | "running" | "stopped" | "error";
  controller: SandboxDesktopController;
  lastAction?: { name: string; durationMs: number };
  lastNavigationMs?: number;
  leaseExpiresAt?: number;
};

export type HeadlessBrowserSession = {
  id: string;
  workspaceId: string | null;
  engine?: BrowserEngine;
  sandboxId?: string;
  controller?: SandboxDesktopController;
  title?: string;
  prompt?: string;
  promptMessageIndex?: number;
  tabs: number;
  tabDetails?: BrowserSessionTab[];
  status:
    | "starting"
    | "running"
    | "approval"
    | "takeover"
    | "idle"
    | "closing"
    | "logout"
    | "error";
  reason?: BrowserSwitchReason;
  closesAt?: number;
  error?: "launch" | "disconnected" | "cleanup";
};

export type BrowserSessionStatus = Pick<
  HeadlessBrowserSession,
  "id" | "status" | "engine" | "sandboxId" | "controller"
> & {
  canTakeControl: boolean;
  tabs: BrowserSessionTab[];
};

export type BrowserSettingsSnapshot = {
  settings: BrowserSettings;
  sessions: HeadlessBrowserSession[];
};

export type BrowserControlCommand =
  | { action: "begin"; tabId?: string }
  | { action: "preview" | "heartbeat" | "end"; token: string }
  | { action: "click"; token: string; x: number; y: number }
  | { action: "pointer"; token: string; phase: "down" | "move" | "up"; x: number; y: number }
  | { action: "pointerCancel"; token: string }
  | { action: "scroll"; token: string; delta: number }
  | { action: "key"; token: string; key: string }
  | { action: "text"; token: string; text: string };

export type BrowserSettings = {
  mode: "webview" | "headless";
  autoSwitch: boolean;
};

export type BrowserSwitchReason = "locked" | "hidden" | "unavailable";

export type BrowserSessionTab = { id: string; site?: string };

export type HeadlessBrowserSession = {
  id: string;
  workspaceId: string | null;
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

export type BrowserSessionStatus = Pick<HeadlessBrowserSession, "id" | "status"> & {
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

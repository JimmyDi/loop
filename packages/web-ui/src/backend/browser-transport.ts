export type BrowserTransport = (
  request: (
    | { sessionId: string; operation: "open"; url: string; newTab?: boolean }
    | {
        sessionId: string;
        operation: "list" | "select" | "close";
        tabId?: string;
        expected?: { url: string };
      }
    | {
        sessionId: string;
        operation:
          | "inspect"
          | "snapshot"
          | "describe"
          | "click"
          | "fill"
          | "press"
          | "submit"
          | "scroll"
          | "find"
          | "back"
          | "forward"
          | "reload";
        expected?: Record<string, unknown>;
        reference?: string;
        value?: string;
        deltaY?: number;
        locator?: { role?: string; text?: string };
        waitForText?: string;
        since?: string;
        wait?: boolean;
        key?: string;
        code?: string;
        modifiers?: string[];
        holdMs?: number;
      }
  ) & { timeoutMs?: number },
  signal: AbortSignal,
) => Promise<unknown>;

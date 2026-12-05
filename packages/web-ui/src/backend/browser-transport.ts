import type { BrowserDomQuery } from "./browser-dom-query";

export type BrowserTransport = (
  request: (
    | { sessionId: string; operation: "availability" }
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
          | "query"
          | "describe"
          | "click"
          | "fill"
          | "typeText"
          | "setFiles"
          | "dropFiles"
          | "chooseFiles"
          | "fileSelection"
          | "press"
          | "submit"
          | "scroll"
          | "find"
          | "back"
          | "forward"
          | "reload";
        expected?: Record<string, unknown>;
        query?: BrowserDomQuery;
        reference?: string;
        value?: string;
        files?: { name: string; type: string; data: string }[];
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

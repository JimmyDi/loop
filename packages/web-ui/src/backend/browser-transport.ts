import type { z } from "zod";

import type { visualColor } from "./browser-visual";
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
          | "screenshot"
          | "focusPointer"
          | "query"
          | "describe"
          | "click"
          | "clickAt"
          | "hover"
          | "fill"
          | "typeText"
          | "setFiles"
          | "dropFiles"
          | "chooseFiles"
          | "fileSelection"
          | "press"
          | "submit"
          | "scroll"
          | "zoom"
          | "find"
          | "back"
          | "forward"
          | "reload";
        expected?: Record<string, unknown>;
        query?: BrowserDomQuery;
        reference?: string;
        point?: { screenshotId: string; x: number; y: number };
        color?: z.infer<typeof visualColor>;
        value?: string;
        files?: { name: string; type: string; data: string }[];
        deltaY?: number;
        scale?: number;
        locator?: { role?: string; text?: string; selector?: string };
        waitForText?: string;
        since?: string;
        wait?: boolean;
        key?: string;
        code?: string;
        modifiers?: string[];
        holdMs?: number;
        caret?: "start" | "end";
      }
  ) & { timeoutMs?: number },
  signal: AbortSignal,
) => Promise<unknown>;

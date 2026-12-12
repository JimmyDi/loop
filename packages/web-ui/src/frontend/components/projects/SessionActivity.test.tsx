import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import type { BrowserSessionStatus } from "../../../shared/browser-settings";
import { HeadlessBrowserSessions } from "../../hooks/useHeadlessBrowserSessions";
import { SessionActivity } from "./SessionActivity";
import type { SessionSummary } from "../../../shared/protocol";
import "../../i18n/setup";

test("waiting suppresses running indicators", () => {
  expect(
    renderToStaticMarkup(
      <SessionActivity session={{ id: "s" } as SessionSummary} waiting generating />,
    ),
  ).toBe("");
});

test("only shows Browsing on the chat that owns the browser session", () => {
  const render = (id: string, sessions: BrowserSessionStatus[]) =>
    renderToStaticMarkup(
      <HeadlessBrowserSessions.Provider value={sessions}>
        <SessionActivity session={{ id } as SessionSummary} waiting={false} generating={false} />
      </HeadlessBrowserSessions.Provider>,
    );
  const browsers: BrowserSessionStatus[] = [
    { id: "chat-a", status: "idle", canTakeControl: true, tabs: [] },
  ];
  expect(render("chat-a", browsers)).toContain(">Browsing</span>");
  expect(render("chat-b", browsers)).not.toContain(">Browsing</span>");
  expect(render("chat-a", [])).not.toContain(">Browsing</span>");

  const sandboxSessions: BrowserSessionStatus[] = [
    {
      id: "chat-a",
      status: "running",
      engine: "sandbox",
      sandboxId: "sb-1",
      controller: "agent",
      canTakeControl: true,
      tabs: [],
    },
  ];
  expect(render("chat-a", sandboxSessions)).toContain(">Desktop</span>");
  expect(render("chat-a", sandboxSessions)).not.toContain(">Browsing</span>");
});

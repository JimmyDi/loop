import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Window } from "happy-dom";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import type { SessionSnapshot } from "../../../shared/protocol";
import type { Message } from "../../../shared/protocol";
import { applyFrame } from "../../../shared/session-projection";
import { pageSnapshot } from "../../../shared/session-history";
import { projectTools } from "../../../shared/tool-projection";
import * as markdownRenderer from "../../lib/markdown";
import "../../i18n/setup";
import { useWorkspace } from "../../state/workspace-store";
import { MessageTimeline } from "./MessageTimeline";

const snapshot: SessionSnapshot = {
  streamId: "stream",
  sessionId: "test",
  workspaceId: "project",
  model: { id: "test", name: "Test", provider: "test" },
  operation: "prompt",
  tools: {},
  state: {
    messages: [],
    isRunning: true,
    hasPendingSave: false,
    outcome: "idle",
    listenerErrors: [],
  },
};

let browser: JSDOM["window"];

beforeEach(() => {
  browser = new JSDOM().window;
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  browser.close();
});

test("MessageTimeline renders the session state without unsupported controls", () => {
  const html = renderToStaticMarkup(
    <MessageTimeline snapshot={{ ...snapshot, operation: "idle" }} connected />,
  );

  expect(html).toContain("Ask a question");
  expect(html).toContain("message-timeline");
});

test("the current model retry replaces the normal progress indicator", () => {
  const retrying = {
    ...snapshot,
    state: { ...snapshot.state, modelRetry: { attempt: 3, maxRetries: 5 } },
  };
  const html = renderToStaticMarkup(<MessageTimeline snapshot={retrying} connected />);
  expect(html.match(/Reconnecting \d\/5/g)).toEqual([
    "Reconnecting 1/5",
    "Reconnecting 2/5",
    "Reconnecting 3/5",
  ]);
  expect(html.match(/model-retry-status" data-active="true"/g)).toHaveLength(1);
  expect(html).not.toContain("Looping...");
  const done = renderToStaticMarkup(
    <MessageTimeline snapshot={{ ...snapshot, operation: "idle" }} connected />,
  );
  expect(done).not.toContain("Reconnecting");
});

test("saved retries stay at their model steps and replace final errors in restored history", () => {
  const messages: Message[] = [
    { role: "user", content: "Current task", timestamp: 1 },
    {
      role: "assistant",
      api: "openai-completions",
      provider: "fixture",
      model: "fixture",
      timestamp: 2,
      stopReason: "error",
      errorMessage: "503: raw provider response",
      content: [
        {
          type: "text",
          text: `Partial reply
Error: Request Failed: 503
raw response body`,
        },
      ],
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    },
  ];
  const render = (operation: SessionSnapshot["operation"], committed: Message[]) =>
    renderToStaticMarkup(
      <MessageTimeline
        connected
        snapshot={{
          ...snapshot,
          operation,
          state: {
            ...snapshot.state,
            messages: committed,
            modelRetry: operation === "prompt" ? { attempt: 5, maxRetries: 5 } : undefined,
            promptTimings: [
              {
                id: "prompt",
                userMessageIndex: 0,
                messageStartIndex: 1,
                startedAt: 1,
                finishedAt: operation === "idle" ? 2001 : undefined,
                messageEndIndex: operation === "idle" ? committed.length : undefined,
                modelRetries: [
                  {
                    attempt: 2,
                    maxRetries: 5,
                    messageIndex: 1,
                    partialText:
                      'First interrupted text\n\nError: Request Failed: 408 {"message":"Timed out"}',
                  },
                  {
                    attempt: 5,
                    maxRetries: 5,
                    messageIndex: 1,
                    partialText: "Second interrupted text\n\nError: invalid argument",
                  },
                ],
              },
            ],
          },
        }}
      />,
    );
  const live = render("prompt", messages.slice(0, 1));
  const history = render("idle", messages);
  for (const html of [live, history]) {
    expect(html).not.toContain("Request Failed");
    expect(html).not.toContain("invalid argument");
    expect(html).not.toContain("raw response body");
    expect(html.match(/Reconnecting \d\/5/g)).toEqual([
      "Reconnecting 1/5",
      "Reconnecting 2/5",
      "Reconnecting 3/5",
      "Reconnecting 4/5",
      "Reconnecting 5/5",
    ]);
    expect(html).toContain("First interrupted text");
    expect(html.match(/Reconnecting 5\/5/g)).toHaveLength(1);
    expect(html.indexOf("First interrupted text")).toBeLessThan(html.indexOf("Reconnecting 2/5"));
    expect(html.indexOf("Reconnecting 2/5")).toBeLessThan(html.indexOf("Second interrupted text"));
    expect(html.indexOf("Second interrupted text")).toBeLessThan(html.indexOf("Reconnecting 5/5"));
  }
  expect(live.match(/model-retry-status" data-active="true"/g)).toHaveLength(1);
  expect(history).not.toContain('model-retry-status" data-active="true"');
  expect(history).toContain("Partial reply");
  const failed = messages[1]!;
  if (failed.role !== "assistant") throw new Error("Expected an assistant message");
  const stopped = render("idle", [messages[0]!, { ...failed, stopReason: "aborted" }]);
  expect(stopped).not.toContain("raw response body");
  const draft = renderToStaticMarkup(
    <MessageTimeline
      connected
      snapshot={{
        ...snapshot,
        state: {
          ...snapshot.state,
          draft: { ...failed, stopReason: "stop" },
          messages: messages.slice(0, 1),
        },
      }}
    />,
  );
  expect(draft).toContain("Partial reply");
  expect(draft).not.toContain("Request Failed");
  expect(draft).not.toContain("raw response body");
  expect(live.indexOf("Working for")).toBeLessThan(live.indexOf("First interrupted text"));
  expect(history.indexOf("Worked for")).toBeLessThan(history.indexOf("First interrupted text"));
  expect(history.indexOf("Reconnecting 5/5")).toBeLessThan(history.indexOf("Partial reply"));
  expect(history).not.toContain("503:");
  expect(history).not.toContain("Response interrupted");
  expect(render("idle", messages.slice(0, 1))).toContain("Reconnecting 5/5");
});

test.each(["ERR_NETWORK", "UND_ERR_SOCKET", "ECONNRESET", null])(
  "retry filtering preserves earlier text and tool calls across content parts (diagnostic=%s)",
  (diagnostic) => {
    const messages: Message[] = [
      { role: "user", content: "Check configuration", timestamp: 1 },
      {
        role: "assistant",
        api: "openai-completions",
        provider: "fixture",
        model: "fixture",
        timestamp: 2,
        stopReason: "error",
        content: [
          { type: "text", text: "First paragraph." },
          { type: "text", text: diagnostic ? `Partial reply.\n${diagnostic}` : "Partial reply." },
          { type: "text", text: "Additional details." },
          { type: "toolCall", id: "read", name: "read", arguments: { path: "config.ts" } },
          { type: "text", text: "Last paragraph." },
        ],
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      },
    ];
    const html = renderToStaticMarkup(
      <MessageTimeline
        connected
        snapshot={{
          ...snapshot,
          operation: "idle",
          tools: projectTools(messages),
          state: { ...snapshot.state, messages, isRunning: false },
        }}
      />,
    );
    expect(html).toContain("First paragraph.");
    expect(html).toContain("Partial reply.");
    expect(html).toContain("Read config.ts");
    if (diagnostic) {
      expect(html).not.toContain(diagnostic);
      expect(html).not.toContain("Additional details.");
      expect(html).not.toContain("Last paragraph.");
    } else {
      expect(html).toContain("Additional details.");
      expect(html).toContain("Last paragraph.");
    }
  },
);

test("opening long history renders the latest three user rounds", () => {
  const messages: Message[] = Array.from({ length: 8 }, (_, index) => ({
    role: "user",
    content: `History request ${index}`,
    timestamp: index,
  }));
  const html = renderToStaticMarkup(
    <MessageTimeline
      snapshot={{ ...snapshot, operation: "idle", state: { ...snapshot.state, messages } }}
      connected
    />,
  );
  browser.document.body.innerHTML = html;
  const bubbles = browser.document.querySelectorAll(".user-message .markdown-text");
  expect([...bubbles].map((bubble) => bubble.textContent?.trim())).toEqual([
    "History request 5",
    "History request 6",
    "History request 7",
  ]);
});

test("sending aligns the actual user message and keeps it steady through snapshot updates", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { render, cleanup, fireEvent } = await import("@testing-library/react/pure");
  let userTop = 800;
  let contentHeight = 950;
  let viewportHeight = 500;
  let scrollTop = 0;
  const originalRect = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    const bounds = originalRect.call(this);
    if (this.classList.contains("user-message")) bounds.y = userTop - scrollTop;
    if (this.classList.contains("timeline-content")) {
      bounds.y = -scrollTop;
      bounds.height = Math.max(contentHeight, Number.parseFloat(this.style.minHeight) || 0);
    }
    if (
      this.parentElement?.classList.contains("timeline-content") &&
      this.getAttribute("aria-hidden") === "true"
    )
      bounds.y = contentHeight - scrollTop;
    return bounds;
  };

  try {
    const parse = vi.spyOn(markdownRenderer, "renderMarkdown");
    const ui = render(<MessageTimeline snapshot={{ ...snapshot, operation: "idle" }} connected />);
    const timeline = ui.container.querySelector<HTMLDivElement>(".message-timeline")!;
    const content = ui.container.querySelector<HTMLDivElement>(".timeline-content")!;
    Object.defineProperties(timeline, {
      clientHeight: { get: () => viewportHeight },
      scrollHeight: {
        get: () => Math.max(contentHeight, Number.parseFloat(content.style.minHeight) || 0),
      },
      scrollTop: {
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = Math.max(0, Math.min(value, timeline.scrollHeight - viewportHeight));
        },
      },
    });
    const sent: SessionSnapshot = {
      ...snapshot,
      state: {
        ...snapshot.state,
        messages: [{ role: "user", content: "**Example request**", timestamp: 0 }],
      },
    };
    ui.rerender(<MessageTimeline snapshot={sent} connected />);
    expect(ui.container.querySelector(".user-message .markdown-text strong")?.textContent).toBe(
      "Example request",
    );
    expect(scrollTop).toBe(800);
    expect(ui.container.querySelector(".user-message")?.getBoundingClientRect().top).toBe(0);
    fireEvent.scroll(timeline);
    const codemode: SessionSnapshot = {
      ...sent,
      tools: { example: { id: "example", name: "codemode", status: "running" } },
    };
    viewportHeight = 200;
    ui.rerender(<MessageTimeline snapshot={codemode} connected />);
    viewportHeight = 500;
    scrollTop = 500;
    fireEvent.scroll(timeline);
    ui.rerender(<MessageTimeline snapshot={structuredClone(codemode)} connected />);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(scrollTop).toBe(800);
    expect(ui.container.querySelector(".user-message")?.getBoundingClientRect().top).toBe(0);
    contentHeight = 1900;
    ui.rerender(<MessageTimeline snapshot={structuredClone(sent)} connected />);
    expect(scrollTop).toBe(800);
    expect(ui.container.querySelector(".jump-latest")).not.toBeNull();
    expect(ui.container.querySelector(".jump-latest-dots")).not.toBeNull();
    ui.rerender(<MessageTimeline snapshot={sent} connected={false} />);
    expect(ui.container.querySelector(".jump-latest")).not.toBeNull();
    expect(ui.container.querySelector(".jump-latest-dots")).toBeNull();
    ui.rerender(<MessageTimeline snapshot={sent} connected />);
    expect(ui.container.querySelector(".jump-latest-dots")).not.toBeNull();
    ui.rerender(<MessageTimeline snapshot={{ ...sent, operation: "idle" }} connected={false} />);
    expect(scrollTop).toBe(800);
    expect(ui.container.querySelector(".jump-latest-dots")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Jump to latest" }));
    expect(scrollTop).toBe(1400);
    expect(ui.container.querySelector(".jump-latest")).toBeNull();

    userTop = 1900;
    contentHeight = 2050;
    ui.rerender(
      <MessageTimeline
        snapshot={{
          ...sent,
          state: {
            ...sent.state,
            messages: [...sent.state.messages, { role: "user", content: [], timestamp: 1 }],
          },
        }}
        connected
      />,
    );
    expect(scrollTop).toBe(1900);
    expect(ui.container.querySelectorAll(".user-message")).toHaveLength(2);

    // A reconnect can include a newly persisted prompt. It is not a local send.
    userTop = 2100;
    contentHeight = 4100;
    scrollTop = 1100;
    fireEvent.scroll(timeline);
    const recovered: SessionSnapshot = {
      ...sent,
      streamId: "reconnected",
      operation: "idle",
      state: {
        ...sent.state,
        messages: [
          ...sent.state.messages,
          { role: "user", content: "Unseen prompt", timestamp: 1 },
          { role: "user", content: "Saved remotely", timestamp: 2 },
        ],
        isRunning: false,
      },
    };
    ui.rerender(<MessageTimeline snapshot={recovered} connected />);
    expect(scrollTop).toBe(1100);
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("reconnecting preserves loaded history, the visible row and its scroll offset", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { render, cleanup } = await import("@testing-library/react/pure");
  const messages: Message[] = Array.from({ length: 12 }, (_, timestamp) => ({
    role: "user",
    content: "Request " + timestamp,
    timestamp,
  }));
  const expanded: SessionSnapshot = {
    ...snapshot,
    operation: "idle",
    history: { start: 0, total: messages.length, userStart: 0 },
    state: { ...snapshot.state, messages, isRunning: false },
  };
  const reconnect = pageSnapshot({ ...structuredClone(expanded), streamId: "new" });
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({ previews: [], bookmarks: [] }));
  try {
    const ui = render(<MessageTimeline snapshot={expanded} connected />);
    const viewport = ui.container.querySelector<HTMLDivElement>(".message-timeline")!;
    const scrolledRow = () => viewport.querySelector('[data-row-key="test:3"]');
    const before = scrolledRow();
    expect(before).not.toBeNull();
    viewport.scrollTop = 504;
    ui.rerender(<MessageTimeline snapshot={expanded} connected={false} />);
    const result = applyFrame(expanded, {
      type: "session.snapshot",
      sessionId: expanded.sessionId,
      streamId: reconnect.streamId,
      seq: 0,
      snapshot: reconnect,
    })!;
    ui.rerender(<MessageTimeline snapshot={result} connected />);
    expect(scrolledRow()).toBe(before);
    expect(viewport.scrollTop).toBe(504);
  } finally {
    cleanup();
    fetcher.mockRestore();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("Looping follows the latest content throughout model and tool generation", async () => {
  const draft = {
    role: "assistant" as const,
    content: [{ type: "text" as const, text: "Partial response" }],
    api: "openai-completions" as const,
    provider: "test",
    model: "test",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop" as const,
    timestamp: 0,
  };
  const user = { role: "user" as const, content: "Example request", timestamp: 0 };
  const waiting: SessionSnapshot = {
    ...snapshot,
    state: { ...snapshot.state, messages: [user] },
  };
  const states: SessionSnapshot[] = [
    waiting,
    { ...waiting, draftIndex: 1, state: { ...waiting.state, draft } },
    {
      ...waiting,
      draftIndex: 1,
      state: {
        ...waiting.state,
        draft: { ...draft, content: [{ type: "thinking", thinking: "Considering the request" }] },
      },
    },
    {
      ...waiting,
      tools: { example: { id: "example", name: "read", status: "running" } },
    },
  ];

  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });

  try {
    for (const state of states) {
      const html = renderToStaticMarkup(<MessageTimeline snapshot={state} connected />);
      expect(html).toContain("Looping...");
      expect(html).toContain('role="status"');
      expect(html).not.toContain("Ask a question");
      expect(html.indexOf("looping-indicator")).toBeGreaterThan(html.indexOf("user-message"));
      expect(html).not.toContain("run-activity-card");
      expect(html).not.toContain("Considering the request");
      if (state.state.draft?.content.some((part) => part.type === "text")) {
        expect(html).toContain("assistant-message");
        expect(html).not.toContain("run-activity-card");
        expect(html).toContain("Partial response");
      } else expect(html).not.toContain("assistant-message");
      expect(html).not.toContain("assistant-avatar");
    }
  } finally {
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("Looping disappears after generation and during disconnection or maintenance", () => {
  for (const outcome of ["success", "cancelled", "error"] as const) {
    const html = renderToStaticMarkup(
      <MessageTimeline
        snapshot={{
          ...snapshot,
          operation: "idle",
          state: { ...snapshot.state, isRunning: false, outcome },
        }}
        connected
      />,
    );
    expect(html).not.toContain("Looping...");
  }
  for (const operation of ["model", "flush", "title"] as const) {
    const html = renderToStaticMarkup(
      <MessageTimeline snapshot={{ ...snapshot, operation }} connected />,
    );
    expect(html).not.toContain("Looping...");
  }
  expect(
    renderToStaticMarkup(<MessageTimeline snapshot={snapshot} connected={false} />),
  ).not.toContain("Looping...");
});

test("reopened history shows phase updates, tools and final replies without execution disclosures", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  try {
    const assistant: Extract<Message, { role: "assistant" }> = {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "Hidden thinking" },
        { type: "text", text: "Inspect configuration before editing." },
        { type: "toolCall", id: "read", name: "read", arguments: { path: "config.ts" } },
      ],
      api: "openai-completions",
      provider: "test",
      model: "test",
      timestamp: 0,
      stopReason: "toolUse",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const result: Message = {
      role: "toolResult",
      toolCallId: "read",
      toolName: "read",
      content: [{ type: "text", text: "Configuration contents" }],
      isError: false,
      timestamp: 0,
    };
    const messages: Message[] = [
      { role: "user", content: "Check configuration", timestamp: 0 },
      assistant,
      result,
      {
        ...assistant,
        content: [{ type: "text", text: "Configuration checked." }],
        stopReason: "stop",
      },
      { role: "user", content: "Next request", timestamp: 0 },
      { ...assistant, content: [{ type: "text", text: "Next answer." }], stopReason: "stop" },
    ];
    const html = renderToStaticMarkup(
      <MessageTimeline
        snapshot={{
          ...snapshot,
          operation: "idle",
          tools: projectTools(messages),
          state: {
            ...snapshot.state,
            messages,
            isRunning: false,
            outcome: "success",
          },
        }}
        connected
      />,
    );
    expect(html).not.toContain("Hidden thinking");
    expect(html).not.toContain("run-activity");
    expect(html).not.toContain("execution-group");
    expect(html).not.toContain("Worked for");
    expect(html.match(/class="tool-card"/g)).toHaveLength(1);
    expect(html).toContain("Read 1 file");
    expect(html.indexOf("Inspect configuration before editing.")).toBeLessThan(
      html.indexOf("Read config.ts"),
    );
    expect(html.indexOf("Read config.ts")).toBeLessThan(html.indexOf("Configuration checked."));
    expect(html.indexOf("Configuration checked.")).toBeLessThan(html.lastIndexOf("Next request"));
  } finally {
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("saved skill selections appear only in their associated user message", async () => {
  const window = new Window();
  const messages: Message[] = [
    { role: "user", content: "First request", timestamp: 0 },
    {
      role: "toolResult",
      toolName: "read",
      toolCallId: "example",
      content: [{ type: "text", text: "Example result" }],
      isError: false,
      timestamp: 0,
    },
    { role: "user", content: "Second request", timestamp: 1 },
    { role: "user", content: "Review is plain text", timestamp: 2 },
  ];
  const skill = {
    id: "review-personal",
    name: "Review",
    path: "skills/review/SKILL.md",
    revision: "saved-revision",
    content: "Saved review instructions",
  };
  const historical: SessionSnapshot = {
    ...snapshot,
    operation: "idle",
    state: {
      ...snapshot.state,
      isRunning: false,
      messages,
      skillLoads: [
        { userTurn: 0, skills: [skill] },
        { userTurn: 1, skills: [{ ...skill, id: "review-project" }, skill] },
      ],
    },
  };
  try {
    for (const state of [historical, structuredClone(historical)]) {
      window.document.body.innerHTML = renderToStaticMarkup(
        <MessageTimeline snapshot={state} connected />,
      );
      const bubbles = window.document.querySelectorAll(".user-message-text");
      expect(bubbles).toHaveLength(3);
      expect(bubbles[0]?.querySelectorAll(".user-message-skill")).toHaveLength(1);
      expect(bubbles[1]?.querySelectorAll(".user-message-skill")).toHaveLength(2);
      expect(bubbles[2]?.querySelectorAll(".user-message-skill")).toHaveLength(0);
      expect(bubbles[0]?.querySelector(".markdown-text p")?.textContent).toBe("First request");
      expect(bubbles[1]?.querySelector(".markdown-text p")?.textContent).toBe("Second request");
      expect(bubbles[2]?.querySelector(".markdown-text p")?.textContent).toBe(
        "Review is plain text",
      );
      expect(window.document.querySelectorAll("details")).toHaveLength(0);
      expect(window.document.body.textContent).not.toContain("Loaded skill");
      expect(window.document.body.textContent).not.toContain(skill.path);
      expect(window.document.body.textContent).not.toContain(skill.content);
      expect(window.document.body.textContent).not.toContain(skill.revision);
    }
    expect(historical.state.messages).toEqual(messages);
  } finally {
    await window.happyDOM.close();
  }
});

test.each([false, true])(
  "compaction restores its marker after user or assistant turns (assistant=%s)",
  (withResult) => {
    const messages: Message[] = [
      { role: "user", content: "First task", timestamp: 1 },
      { role: "user", content: "Latest task", timestamp: 2 },
    ];
    if (withResult) {
      messages.push({
        role: "toolResult",
        toolName: "read",
        toolCallId: "example",
        content: [{ type: "text", text: "Example result" }],
        isError: false,
        timestamp: 3,
      });
    }
    const active: SessionSnapshot = {
      ...snapshot,
      operation: "compact",
      compactionStartedAt: Date.now() - 5000,
      state: { ...snapshot.state, messages },
    };
    const render = (current: SessionSnapshot) =>
      renderToStaticMarkup(<MessageTimeline snapshot={current} connected />);
    const running = render(active);
    expect(running).toContain("Working for 5s");
    expect(running).toContain("Compacting context");
    expect(running).not.toContain("Looping...");
    expect(running).not.toContain("Context compacted");
    expect(running.indexOf("Compacting context")).toBeGreaterThan(running.indexOf("Latest task"));
    const finished: SessionSnapshot = {
      ...active,
      operation: "idle",
      compactionStartedAt: undefined,
      state: {
        ...active.state,
        isRunning: false,
        compaction: {
          id: "example",
          firstKeptMessageIndex: 1,
          historyMessageCount: messages.length,
          timestamp: 1,
        },
      },
    };
    const completed = render(finished);
    expect(completed).toContain("Context compacted");
    expect(completed).not.toContain("Working for");
    expect(completed).not.toContain("Compacting context");
    const reopened = render({
      ...finished,
      state: {
        ...finished.state,
        messages: [...messages, { role: "user", content: "Continue working", timestamp: 3 }],
      },
    });
    expect(reopened.indexOf("Context compacted")).toBeLessThan(
      reopened.lastIndexOf("Continue working"),
    );
    expect(reopened.match(/Context compacted/g)).toHaveLength(1);
    expect(
      render({ ...finished, state: { ...finished.state, hasPendingSave: true } }),
    ).not.toContain("Context compacted");
    for (const error of ["Compaction cancelled", "Summary unavailable", "Nothing to compact"]) {
      const failed = render({
        ...active,
        operation: "idle",
        compactionStartedAt: undefined,
        commandError: error,
      });
      expect(failed).not.toContain("Context compacted");
      expect(failed).not.toContain("Compacting context");
    }
  },
);

test("automatic compaction replaces looping status during a prompt and anchors its marker before continuation", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  try {
    const messages: Message[] = [
      { role: "user", content: "Previous task", timestamp: 1 },
      { role: "user", content: "Current task", timestamp: 2 },
      {
        role: "assistant",
        api: "openai-completions",
        provider: "fixture",
        model: "fixture",
        timestamp: 3,
        stopReason: "stop",
        content: [{ type: "text", text: "Before compaction" }],
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      },
    ];
    const active: SessionSnapshot = {
      ...snapshot,
      state: {
        ...snapshot.state,
        messages,
        activeCompaction: { startedAt: Date.now() - 5000, historyMessageCount: 3 },
      },
    };
    const render = (value: SessionSnapshot) =>
      renderToStaticMarkup(<MessageTimeline snapshot={value} connected />);
    expect(render(active)).toContain("Compacting context");
    expect(render(active)).not.toContain("Looping...");
    const finished: SessionSnapshot = {
      ...active,
      state: {
        ...active.state,
        activeCompaction: undefined,
        promptTimings: [{ userMessageIndex: 1, startedAt: 1, finishedAt: 2001 }],
        compaction: {
          id: "fixture",
          firstKeptMessageIndex: 1,
          historyMessageCount: 3,
          timestamp: 4,
        },
        messages: [
          ...messages,
          { ...messages[2]!, content: [{ type: "text", text: "After compaction" }] } as Message,
        ],
      },
    };
    const html = render(finished);
    expect(html).toContain("Looping...");
    expect(html.indexOf("Context compacted")).toBeGreaterThan(html.indexOf("Before compaction"));
    expect(html.indexOf("Context compacted")).toBeLessThan(html.indexOf("After compaction"));
    expect(html.match(/Worked for/g)).toHaveLength(1);
  } finally {
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test.each(["rail", "workspace"])(
  "unloaded %s jumps align at the top after measurement without triggering paging",
  async (source) => {
    const { active, messageJump } = useWorkspace.getState();
    const window = new Window();
    const previous = { window: globalThis.window, document: globalThis.document };
    Object.assign(globalThis, { window, document: window.document });
    const { render, cleanup, fireEvent, act } = await import("@testing-library/react/pure");
    const messages: Message[] = Array.from({ length: 100 }, (_, timestamp) => ({
      role: "user",
      content: "Request " + timestamp,
      timestamp,
    }));
    const live: SessionSnapshot = {
      ...snapshot,
      operation: "idle",
      history: { start: 97, total: 100, userStart: 97 },
      state: { ...snapshot.state, messages: messages.slice(97), isRunning: false },
    };
    const requests: string[] = [];
    const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/navigation"))
        return Response.json({
          previews: messages.map((message, index) => ({
            index,
            user: "Request " + index,
            reply: "",
          })),
          bookmarks: [],
        });
      requests.push(url.search);
      const target = url.searchParams.get("target");
      const before = url.searchParams.get("before");
      const start =
        target !== null ? Math.max(0, Number(target) - 1) : Math.max(0, Number(before) - 3);
      const end = before !== null ? Number(before) : Math.min(100, start + 3);
      return Response.json({
        streamId: "stream",
        start,
        end,
        total: 100,
        userStart: start,
        messages: messages.slice(start, end),
      });
    });
    let top = 0;
    const rect = window.HTMLElement.prototype.getBoundingClientRect;
    window.HTMLElement.prototype.getBoundingClientRect = function () {
      const bounds = rect.call(this);
      if (this.classList.contains("message-timeline")) bounds.height = 200;
      if (this.classList.contains("timeline-content")) bounds.y = -top + 20;
      if (this.classList.contains("virtual-list")) bounds.y = -top + 20;
      if (this.classList.contains("virtual-row")) {
        let offset = 0;
        for (const sibling of this.parentElement!.children) {
          if (sibling === this) break;
          offset += sibling.classList.contains("virtual-row")
            ? 100
            : Number.parseFloat((sibling as unknown as HTMLElement).style.height) || 0;
        }
        bounds.y = offset - top + 20;
        bounds.height = 100;
      }
      if (this.classList.contains("user-message"))
        return this.parentElement!.getBoundingClientRect();
      if (
        this.parentElement?.classList.contains("timeline-content") &&
        this.getAttribute("aria-hidden") === "true"
      )
        bounds.y = this.parentElement.querySelectorAll(".virtual-row").length * 100 - top + 20;
      return bounds;
    };
    try {
      const ui = render(<MessageTimeline snapshot={live} connected />);
      const element = ui.container.querySelector<HTMLDivElement>(".message-timeline")!;
      element.style.paddingTop = "20px";
      Object.defineProperties(element, {
        clientHeight: { value: 200 },
        scrollHeight: {
          get: () =>
            Math.max(
              300,
              Number.parseFloat(
                ui.container.querySelector<HTMLElement>(".timeline-content")!.style.minHeight,
              ) || 0,
            ),
        },
        scrollTop: {
          get: () => top,
          set: (value: number) => {
            top = Math.max(0, value);
          },
        },
      });
      await act(async () => {});
      await act(async () => {
        if (source === "workspace")
          useWorkspace.getState().open({ id: "test", workspaceId: "project" }, 4);
        else fireEvent.click(ui.getByRole("button", { name: "Turn 5: Request 4" }));
      });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toContain("target=4");
      expect(
        ui.container.querySelector('[data-row-key="test:4"]')!.getBoundingClientRect().top,
      ).toBe(20);
      fireEvent.scroll(element);
      expect(requests).toHaveLength(1);
      await act(async () => fireEvent.wheel(element, { deltaY: -10 }));
      expect(requests).toHaveLength(2);
      expect(requests[1]).toContain("before=3");
      expect(
        ui.container.querySelector('[data-row-key="test:4"]')!.getBoundingClientRect().top,
      ).toBe(20);
      await act(async () =>
        fireEvent.click(ui.getByRole("button", { name: "Turn 100: Request 99" })),
      );
      expect(
        ui.container.querySelector('[data-row-key="test:99"]')!.getBoundingClientRect().top,
      ).toBe(20);
      expect(requests).toHaveLength(2);
      fireEvent.scroll(element);
      expect(requests).toHaveLength(2);
    } finally {
      cleanup();
      useWorkspace.setState({ active, messageJump });
      fetcher.mockRestore();
      window.HTMLElement.prototype.getBoundingClientRect = rect;
      Object.assign(globalThis, previous);
      await window.happyDOM.close();
    }
  },
);

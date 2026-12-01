import { expect, test } from "vitest";
import type { Model } from "@earendil-works/pi-ai";

import { SessionManager } from "../session-manager";
import { ToolApprovals } from "../approvals/tool-approvals";
import type { SessionOptions } from "../types/session";
import { buildSessionModelContext } from "./session-model-context";

test("request and idle estimate share declarations, catalog rules and permission instructions", async () => {
  const model: Model<"openai-completions"> = {
    id: "fixture",
    provider: "fixture",
    api: "openai-completions",
    name: "Fixture",
    baseUrl: "https://example.invalid",
    input: ["text"],
    reasoning: false,
    contextWindow: 32000,
    maxTokens: 512,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const options: SessionOptions = {
    model,
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Project instructions",
    tools: [
      {
        name: "read",
        description: "Read fixture",
        parameters: { type: "object" },
        execute: () => {
          throw new Error("Must not execute");
        },
      },
    ],
    modelRuntime: {
      getModel: () => model,
      getModels: () => [model],
      checkModel: async () => {
        throw new Error("Must not authenticate");
      },
      streamSimple: () => {
        throw new Error("Must not dispatch");
      },
    },
  };
  const restricted = buildSessionModelContext(options, model, "read-only");
  expect(restricted.systemPrompt).toContain("Project instructions");
  expect(restricted.systemPrompt).toContain('["request_user_input","read"]');
  expect(restricted.systemPrompt).toContain("<permissions>");
  expect(restricted.systemPrompt).toContain("read-only");
  expect(restricted.tools.slice(1)).toEqual(options.tools);
  expect(restricted.tools[0]?.name).toBe("request_user_input");
  const full = buildSessionModelContext(options, model, "danger-full-access");
  expect(full.systemPrompt).toContain("danger-full-access");
  expect(full.systemPrompt).not.toBe(restricted.systemPrompt);

  const withBrowser = buildSessionModelContext(
    {
      ...options,
      tools: [],
      codemodeTools: [
        {
          name: "browser",
          description: "Operate the current desktop tab",
          parameters: { type: "object" },
          execute: async () => [{ type: "text", text: "page fixture" }],
        },
      ],
    },
    model,
  );
  expect(withBrowser.tools.map(({ name }) => name)).toEqual(["request_user_input", "codemode"]);
  const code =
    "text((await describeTool('browser')).description); return await tools.browser({ action: 'snapshot' });";
  const approvals = new ToolApprovals(async () => {
    throw new Error("Unexpected approval");
  });
  approvals.onEvent({
    type: "tool_execution_start",
    toolCallId: "fixture",
    toolName: "codemode",
    args: { code },
  });
  const [codemode] = approvals.bind(withBrowser.tools.slice(1));
  expect(codemode?.description).toContain("Script-only tools: browser");
  expect(codemode?.description).not.toContain("Operate the current desktop tab");
  expect(await codemode?.execute({ code }, new AbortController().signal)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining("page fixture") }),
      expect.objectContaining({ text: expect.stringContaining("Operate the current desktop tab") }),
    ]),
  );
});

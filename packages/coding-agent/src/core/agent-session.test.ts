import { PermissionPolicy } from "./permissions/policy";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { vi, expect, test } from "vitest";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { Api, AssistantMessage, Context, Model } from "@earendil-works/pi-ai";

import { createAgentSession } from "./sdk";
import type { ModelRuntime } from "./model-runtime";
import { SessionManager } from "./session-manager";
import { SettingsManager } from "./settings-manager";
import { AgentSession } from "./agent-session";
import { AgentSessionRuntime } from "./agent-session-runtime";
import type { ApprovalRequest, ApprovalResult } from "./approvals/types";
import { ContextBudgetExceededError } from "./context-budget";
import type { ContextBudget } from "./context-budget";
import { McpManager } from "./mcp/mcp-manager";
import type { McpConnection } from "./mcp/connection";
import { SkillManager } from "./skills/skill-manager";

test("host questions use session input and respect cancellation", async () => {
  const { session } = await createAgentSession({
    model,
    modelRuntime: runtime(() => stream()),
    noContextFiles: true,
    settingsManager: SettingsManager.inMemory(),
    sessionManager: SessionManager.inMemory(),
    tools: [],
  });
  try {
    const controller = new AbortController();
    const questions = [{ id: "review", text: "Check the page" }];
    expect((await session.requestUserInput(questions, controller.signal)).outcome).toBe(
      "unavailable",
    );
    session.registerUserInputHandler(() => {});
    const waiting = session.requestUserInput(questions, controller.signal);
    expect(session.state.pendingUserInputs?.[0]?.questions).toEqual(questions);
    controller.abort();
    expect((await waiting).outcome).toBe("cancelled");
  } finally {
    await session.dispose();
  }
});

test("approval APIs expose pending snapshots, isolate listeners and preserve managed authority", async () => {
  const options = {
    model,
    modelRuntime: runtime(() => stream()),
    noContextFiles: true,
    settingsManager: SettingsManager.inMemory(),
    sessionManager: SessionManager.inMemory(),
    tools: [],
  };
  const { session } = await createAgentSession(options);
  const input = { toolName: "write", toolCallId: "test-call", reason: "Review operation" };
  const seen: string[] = [];
  const respond = (request: ApprovalRequest) =>
    session.respondToApproval({ ...request, decision: "allowed-once" });
  session.subscribe((event) => {
    if (event.type === "approval_requested") {
      Object.assign(event.request, { reason: "modified observer snapshot" });
      throw new Error("observer failed");
    }
  });
  session.subscribe(async (event) => {
    if (event.type === "approval_requested") throw new Error("async observer failed");
  });
  session.subscribe((event) => {
    seen.push(event.type);
  });
  try {
    expect((await session.requestApproval(input)).outcome).toBe("unavailable");
    expect(session.state.listenerErrors).toContain("observer failed");
    expect(session.state.listenerErrors).toContain("async observer failed");
    const detach = session.registerApprovalHandler(() => {});
    const waiting = session.requestApproval(input);
    const request = session.state.pendingApprovals![0]!;
    expect(request.reason).toBe(input.reason);
    Object.assign(request, { reason: "modified state snapshot" });
    expect(session.state.pendingApprovals![0]!.reason).toBe(input.reason);
    await expect(session.prompt("blocked")).rejects.toThrow("pending approvals");
    await expect(session.setPermissionPreset("workspace-write")).rejects.toThrow(
      "pending approvals",
    );
    await expect(session.setModel(model)).rejects.toThrow("pending approvals");
    expect(respond(request)).toBe(true);
    expect((await waiting).outcome).toBe("allowed-once");
    expect(respond(request)).toBe(false);
    expect(session.state.pendingApprovals).toEqual([]);
    expect(session.permissionPreset).toBe("read-only");
    expect(session.sessionManager.getHeader()).not.toHaveProperty("pendingApprovals");
    expect(session.state.messages).toEqual([]);
    detach();
    session.registerApprovalHandler((next) => {
      respond(next);
    });
    seen.length = 0;
    expect((await session.requestApproval(input)).outcome).toBe("allowed-once");
    expect(seen).toEqual(["approval_requested", "approval_resolved"]);
    await session.setPermissionPreset("danger-full-access");
    expect((await session.requestApproval(input)).outcome).toBe("rejected");
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("MCP discovery cannot block prompts; ready tools join the next prompt and execute with approval", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-session-mcp-"));
  const ready = Promise.withResolvers<McpConnection>();
  const manager = new McpManager(join(directory, "mcp.json"), () => ready.promise);
  const dispatched = vi.fn(async () => [{ type: "text" as const, text: "synthetic MCP result" }]);
  const requests: Context[] = [];
  const labels: string[] = [];
  const storage = await SessionManager.create(directory, directory);
  const { session } = await createAgentSession({
    cwd: directory,
    agentDir: directory,
    sessionManager: storage,
    settingsManager: SettingsManager.inMemory(),
    noContextFiles: true,
    tools: ["read"],
    model,
    mcpManager: manager,
    permissionPreset: "danger-full-access",
    modelRuntime: runtime((_model, context) => {
      requests.push(structuredClone(context));
      const external = context.tools?.find((tool) => tool.name === "codemode");
      return stream(
        requests.length === 2 && external
          ? answer(
              [
                { type: "text", text: "Read the MCP fixture." },
                {
                  type: "toolCall",
                  id: "mcp-call",
                  name: external.name,
                  arguments: {
                    code: 'const found = await searchTools("example", {namespace: "fixture"}); const result = await tools[found[0].name]({value: "input"}); text(result.content);',
                  },
                },
              ],
              "toolUse",
            )
          : answer(),
      );
    }),
  });
  session.registerApprovalHandler((request) => {
    expect(request.operation).toMatchObject({ kind: "mcp-tool", arguments: { value: "input" } });
    expect(request.policy).toBe("ask");
    session.respondToApproval({ ...request, decision: "allowed-once" });
  });
  session.subscribe((event) => {
    if (event.type === "tool_execution_start" && event.toolDisplayName)
      labels.push(event.toolDisplayName);
  });
  try {
    await manager.save(
      {
        id: "fixture",
        name: "Fixture",
        enabled: true,
        transport: "stdio",
        command: "synthetic-command",
        args: [],
        env: [],
        envVars: [],
        cwd: "",
      },
      true,
    );
    await session.prompt("First prompt while MCP is connecting");
    expect(requests[0]!.tools?.map((tool) => tool.name)).toEqual([
      "request_user_input",
      "read",
      "load_skill",
    ]);
    expect(requests[0]!.systemPrompt).toContain("<tool_usage>");
    expect(requests[0]!.systemPrompt).toContain('["request_user_input","read","load_skill"]');
    expect(requests[0]!.systemPrompt).not.toContain("- mcp_");
    expect(requests[0]!.systemPrompt).not.toContain("<mcp_servers>");
    ready.resolve({
      instructions: "Read synthetic fixture data.\nAdditional instructions stay on the server.",
      tools: [
        {
          name: "example",
          inputSchema: {
            type: "object",
            properties: {
              value: { type: "string", description: "deferred-schema-fixture ".repeat(1000) },
            },
            required: ["value"],
          },
        },
      ],
      call: dispatched,
      refresh: async () => [],
      close: async () => {},
    });
    await vi.waitFor(() => expect(manager.tools(directory)).toHaveLength(1));
    await session.prompt("Use the newly ready MCP");
    expect(session.modelInputProjection?.sources).toEqual([
      { type: "history", messageIndex: 0 },
      { type: "history", messageIndex: 1 },
      { type: "history", messageIndex: 2 },
      { type: "history", messageIndex: 3 },
      { type: "history", messageIndex: 4 },
    ]);
    expect(session.modelInputProjection?.historyMessageCount).toBe(5);
    expect(requests[1]!.tools).toHaveLength(4);
    expect(requests[1]!.tools?.map((tool) => tool.name)).toEqual([
      "request_user_input",
      "read",
      "load_skill",
      "codemode",
    ]);
    expect(requests[1]!.systemPrompt).not.toContain("Complete direct-call tool names");
    expect(requests[1]!.systemPrompt).not.toContain("- read:");
    expect(requests[1]!.systemPrompt).toContain(
      '["request_user_input","read","load_skill","codemode"]',
    );
    expect(requests[1]!.systemPrompt).toContain(
      "exact literal name field of each tool declaration (tools[].name)",
    );
    expect(requests[1]!.systemPrompt).toContain(
      "Never add, remove or rewrite namespaces or prefixes such as functions.",
    );
    expect(requests[1]!.tools?.find((tool) => tool.name === "read")).toMatchObject({
      description: expect.any(String),
      parameters: expect.objectContaining({ type: "object" }),
    });
    expect(requests[1]!.systemPrompt).toContain(
      "multi_tool_use.parallel is NOT a registered tool in this run",
    );
    expect(requests[1]!.tools!.some((tool) => tool.name.startsWith("mcp_"))).toBe(false);
    expect(JSON.stringify(requests[1])).not.toContain("deferred-schema-fixture");
    const external = manager.tools(directory)[0]!;
    expect(requests[1]!.systemPrompt).toContain(
      "- fixture (Fixture; codemode): Read synthetic fixture data.",
    );
    expect(requests[1]!.systemPrompt).toContain("<mcp_servers>");
    expect(requests[1]!.systemPrompt).not.toContain(external.name);
    expect(requests[1]!.systemPrompt).not.toContain("Additional instructions");
    expect(requests[2]!.systemPrompt).toBe(requests[1]!.systemPrompt);
    expect(dispatched).toHaveBeenCalledWith("example", { value: "input" }, expect.any(AbortSignal));
    expect(
      session.state.messages.some(
        (message) =>
          message.role === "toolResult" &&
          message.content.some(
            (item) => item.type === "text" && item.text.includes("synthetic MCP result"),
          ),
      ),
    ).toBe(true);
    expect(session.state.contextBudget?.fits).not.toBe(false);
    expect(labels).toEqual(["Codemode"]);
    const result = session.sessionManager.messages.find((message) => message.role === "toolResult");
    expect(result).toMatchObject({ details: { loopDisplayName: "Codemode" } });
    const restored = await SessionManager.open(storage.sessionFile!);
    expect(restored.messages.find((message) => message.role === "toolResult")).toMatchObject({
      toolName: result?.role === "toolResult" ? result.toolName : undefined,
      details: { loopDisplayName: "Codemode" },
    });
    await manager.setEnabled("fixture", false);
    await session.prompt("Next prompt with MCP disabled");
    expect(requests.at(-1)!.tools?.map((tool) => tool.name)).toEqual([
      "request_user_input",
      "read",
      "load_skill",
    ]);
    expect(requests.at(-1)!.systemPrompt).not.toContain("- " + external.name);
    expect(requests.at(-1)!.systemPrompt).not.toContain("<mcp_servers>");
    expect(requests.at(-1)!.systemPrompt).not.toContain("Complete direct-call tool names");
    expect(requests.at(-1)!.systemPrompt).not.toContain("codemode");
    expect(session.state.messages.find((message) => message.role === "toolResult")).toMatchObject({
      details: { loopDisplayName: "Codemode" },
    });
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
    await manager.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("run abort cancels approval waits and normal completion drains unawaited requests", async () => {
  const input = { toolName: "test-operation", toolCallId: "test-call", reason: "Review operation" };
  for (const cancel of [true, false]) {
    const ready = Promise.withResolvers<ApprovalRequest>();
    let pending!: Promise<ApprovalResult>;
    let calls = 0;
    const session = new AgentSession({
      model,
      systemPrompt: "Test",
      sessionManager: SessionManager.inMemory(),
      modelRuntime: runtime(() =>
        stream(
          ++calls === 1
            ? answer(
                [{ type: "toolCall", name: input.toolName, id: input.toolCallId, arguments: {} }],
                "toolUse",
              )
            : answer(),
        ),
      ),
      tools: [
        {
          name: input.toolName,
          description: "Synthetic operation",
          parameters: { type: "object", properties: {} },
          execute: async () => {
            pending = session.requestApproval(input);
            if (cancel) await pending;
            return [{ type: "text", text: "No action performed" }];
          },
        },
      ],
    });
    session.registerApprovalHandler((request) => {
      ready.resolve(request);
    });
    const running = session.prompt("test").catch((error: unknown) => error);
    try {
      const request = await ready.promise;
      if (cancel) await session.abort();
      await running;
      expect((await pending).outcome).toBe("cancelled");
      expect(session.respondToApproval({ ...request, decision: "allowed-once" })).toBe(false);
      expect(session.state.pendingApprovals).toEqual([]);
      expect(session.state.outcome).toBe(cancel ? "cancelled" : "success");
      expect(session.state.isRunning).toBe(false);
    } finally {
      await session.abort();
      session.dispose();
      await session.flushTrace();
    }
  }
});

test("session replacement requires approval cancellation and never carries decisions or handlers", async () => {
  const factory = async ({ sessionManager }: { sessionManager: SessionManager }) => ({
    session: new AgentSession({
      model,
      modelRuntime: runtime(() => stream()),
      tools: [],
      systemPrompt: "Test",
      sessionManager,
    }),
  });
  const { session } = await factory({ sessionManager: SessionManager.inMemory() });
  const sessionRuntime = new AgentSessionRuntime(session, factory);
  const input = { toolName: "write", toolCallId: "test-call", reason: "Review operation" };
  session.registerApprovalHandler(() => {});
  const waiting = session.requestApproval(input);
  const request = session.state.pendingApprovals![0]!;
  await expect(sessionRuntime.newSession()).rejects.toThrow("pending approvals");
  await session.abort();
  expect((await waiting).outcome).toBe("cancelled");
  await sessionRuntime.newSession();
  expect(sessionRuntime.session.state.pendingApprovals).toEqual([]);
  expect(sessionRuntime.session.respondToApproval({ ...request, decision: "allowed-once" })).toBe(
    false,
  );
  expect((await sessionRuntime.session.requestApproval(input)).outcome).toBe("unavailable");
  await expect(session.requestApproval(input)).rejects.toThrow("disposed");
  expect(() => session.registerApprovalHandler(() => {})).toThrow("disposed");
  sessionRuntime.session.registerApprovalHandler(() => {});
  const closing = sessionRuntime.session.requestApproval(input);
  await sessionRuntime.dispose();
  expect((await closing).outcome).toBe("cancelled");
  expect(sessionRuntime.session.state.pendingApprovals).toEqual([]);
});

test("disposing an idle session cancels pending approvals before clearing observers", async () => {
  const session = new AgentSession({
    model,
    modelRuntime: runtime(() => stream()),
    tools: [],
    systemPrompt: "Test",
    sessionManager: SessionManager.inMemory(),
  });
  const outcomes: string[] = [];
  session.subscribe((event) => {
    if (event.type === "approval_resolved") outcomes.push(event.result.outcome);
  });
  session.registerApprovalHandler(() => {});
  const pending = session.requestApproval({
    toolName: "write",
    toolCallId: "test",
    reason: "Review",
  });
  session.dispose();
  await session.flushTrace();
  expect((await pending).outcome).toBe("cancelled");
  expect(outcomes).toEqual(["cancelled"]);
  expect(session.state.pendingApprovals).toEqual([]);
});

test("session presets enforce built-in tools, persist, reject busy changes and restore saved permissions", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-session-permission-test-"));
  const manager = await SessionManager.create(root, join(root, "storage"));
  const skills = new SkillManager(join(root, "agent-data"), join(root, "shared"));
  await skills.refresh(root);
  let calls = 0;
  const policies: string[] = [];
  const contexts: Context[] = [];
  const modelRuntime = runtime((_model, context) => {
    policies.push(context.systemPrompt ?? "");
    contexts.push(structuredClone(context));
    return stream(
      ++calls % 2 === 1
        ? answer(
            [
              {
                type: "toolCall",
                id: "write-" + calls,
                name: "write",
                arguments: { path: "file", content: "value" },
              },
            ],
            "toolUse",
          )
        : answer(),
    );
  });
  const options = {
    model,
    modelRuntime,
    noContextFiles: true,
    sessionManager: manager,
    agentDir: join(root, "agent-data"),
    skillManager: skills,
    settingsManager: SettingsManager.inMemory(),
  };
  try {
    const { session } = await createAgentSession(options);
    expect(session.permissionPreset).toBe("read-only");
    expect(session.state.permissionPreset).toBe("read-only");
    expect(manager.getHeader().permissionPreset).toBe("read-only");
    let approvalDeliveries = 0;
    session.registerApprovalHandler((request) => {
      approvalDeliveries++;
      session.respondToApproval({ ...request, decision: "rejected" });
    });
    const denied = session.prompt("Try write");
    await expect(session.setPermissionPreset("danger-full-access")).rejects.toThrow(
      "already running",
    );
    await denied;
    expect(approvalDeliveries).toBe(1);
    expect(await existsSync(join(root, "file"))).toBe(false);
    expect(session.state.messages.find((message) => message.role === "toolResult")).toMatchObject({
      isError: true,
    });
    const events: string[] = [];
    session.subscribe((event) => {
      events.push(event.type);
    });
    await session.setPermissionPreset("workspace-write");
    expect(events).toEqual(["permission_changed"]);
    await session.prompt("Write allowed");
    expect(await readFile(join(root, "file"), "utf8")).toBe("value");
    expect(new Set(policies).size).toBe(2);
    expect(policies[0]).toContain("Current permission preset: read-only");
    expect(contexts[2]?.systemPrompt).toContain("Current permission preset: workspace-write");
    expect(contexts[2]?.messages.slice(0, contexts[1]?.messages.length)).toEqual(
      contexts[1]?.messages,
    );
    expect(contexts[1]?.messages.slice(0, 1)).toEqual(contexts[0]?.messages);
    expect(manager.getRuntimeContexts()).toHaveLength(0);
    expect(manager.getSystemPromptCheckpoints()).toHaveLength(2);
    expect(manager.getSystemPromptCheckpoints()[1]?.sections.permissions).toContain(
      "workspace-write",
    );
    expect(JSON.stringify(session.state.messages)).not.toContain("Current permission preset:");
    session.dispose();
    await session.flushTrace();
    const { session: reopened } = await createAgentSession({
      ...options,
      sessionManager: await SessionManager.open(manager.sessionFile!),
    });
    expect(reopened.permissionPreset).toBe("workspace-write");
    expect(reopened.modelInputProjection).toBeUndefined();
    await reopened.prompt("Write after restore");
    expect(reopened.modelInputProjection?.historyMessageCount).toBe(11);
    expect(
      reopened.modelInputProjection?.sources.filter((source) => source.type === "runtime-context"),
    ).toEqual([]);
    expect(reopened.sessionManager.getRuntimeContexts()).toEqual(manager.getRuntimeContexts());
    expect(contexts[4]?.messages.slice(0, contexts[3]?.messages.length)).toEqual(
      contexts[3]?.messages,
    );
    expect(policies[4]).toBe(policies[2]);
    reopened.dispose();
    await reopened.flushTrace();
  } finally {
    await skills.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("reopening storage restores no pending approval, decision or handler", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".approval-restore-test-"));
  const manager = await SessionManager.create(root, join(root, "storage"));
  const options = {
    model,
    modelRuntime: runtime(() => stream()),
    noContextFiles: true,
    agentDir: join(root, "agent-data"),
    settingsManager: SettingsManager.inMemory(),
    tools: [],
  };
  const { session } = await createAgentSession({ ...options, sessionManager: manager });
  const input = { toolName: "write", toolCallId: "test-call", reason: "Review operation" };
  try {
    session.registerApprovalHandler(() => {});
    const waiting = session.requestApproval(input);
    const request = session.state.pendingApprovals![0]!;
    const { session: restored } = await createAgentSession({
      ...options,
      sessionManager: await SessionManager.open(manager.sessionFile!),
    });
    try {
      expect(restored.sessionId).toBe(session.sessionId);
      expect(restored.state.pendingApprovals).toEqual([]);
      expect(restored.respondToApproval({ ...request, decision: "allowed-once" })).toBe(false);
      expect((await restored.requestApproval(input)).outcome).toBe("unavailable");
      const stored = await readFile(manager.sessionFile!, "utf8");
      expect(stored).not.toContain(request.requestId);
      expect(stored).not.toContain(input.reason);
      expect(session.respondToApproval({ ...request, decision: "allowed-once" })).toBe(true);
      expect((await waiting).outcome).toBe("allowed-once");
      expect(restored.permissionPreset).toBe("read-only");
    } finally {
      restored.dispose();
      await restored.flushTrace();
    }
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
    await rm(root, { recursive: true, force: true });
  }
});

const model: Model<Api> = {
  id: "test",
  provider: "local-test",
  api: "openai-completions",
  name: "Test",
  baseUrl: "https://example.invalid",
  input: ["text"],
  reasoning: false,
  contextWindow: 4096,
  maxTokens: 512,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

test("each tool continuation retains the caller cap and observes final payload limits", async () => {
  let requests = 0;
  let executions = 0;
  const budgets: ContextBudget[] = [];
  const session = new AgentSession({
    model,
    maxTokens: 128,
    modelRuntime: runtime(async (selected, _context, options) => {
      expect(options?.maxTokens).toBe(128);
      await options?.onPayload?.({ max_completion_tokens: 96 }, selected);
      requests++;
      return stream(
        requests === 1
          ? answer(
              [{ type: "toolCall", id: "fixture-call", name: "fixture", arguments: {} }],
              "toolUse",
            )
          : answer(),
      );
    }),
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture instructions",
    tools: [
      {
        name: "fixture",
        description: "Read fixture",
        parameters: { type: "object", properties: {} },
        execute: () => {
          executions++;
          return [{ type: "text", text: "Fixture result" }];
        },
      },
    ],
  });
  session.subscribe((event) => {
    if (event.type === "context_budget") budgets.push(event.budget);
  });
  try {
    await session.prompt("Read the fixture");
    expect(requests).toBe(2);
    expect(executions).toBe(1);
    expect(budgets.map((budget) => budget.reservedOutputTokens)).toEqual([128, 128, 128, 128]);
    expect(budgets.map((budget) => budget.requestOutputTokenLimit)).toEqual([
      undefined,
      96,
      undefined,
      96,
    ]);
    expect(session.state.contextBudget?.requestOutputTokenLimit).toBe(96);
    expect(session.sessionManager.messages).toHaveLength(4);
    expect(model.maxTokens).toBe(512);
  } finally {
    session.dispose();
    await session.flushTrace();
  }
});

test("a tool continuation retries the model, preserves interrupted text outside model history", async () => {
  const contexts: Context[] = [];
  const execute = vi.fn(() => [{ type: "text" as const, text: "Fixture result" }]);
  const session = new AgentSession({
    model,
    modelRuntime: runtime(async (selected, context, options) => {
      contexts.push(structuredClone(context));
      if (contexts.length === 1) {
        return stream(
          answer(
            [{ type: "toolCall", id: "fixture-call", name: "fixture", arguments: {} }],
            "toolUse",
          ),
        );
      }
      if (contexts.length === 2) {
        await options?.onResponse?.({ status: 200, headers: {} }, selected);
        const failed = answer([{ type: "text", text: "Interrupted draft" }], "error");
        return stream({ ...failed, errorMessage: "Stream ended without finish_reason" });
      }
      if (contexts.length === 3) {
        await options?.onResponse?.({ status: 503, headers: { "retry-after-ms": "1" } }, selected);
        const failed = createAssistantMessageEventStream();
        failed.push({
          type: "error",
          reason: "error",
          error: { ...answer([], "error"), errorMessage: "503 unavailable" },
        });
        return failed;
      }
      if (contexts.length === 4) {
        await options?.onResponse?.({ status: 200, headers: {} }, selected);
        return stream({
          ...answer([{ type: "text", text: "Second interrupted draft" }], "error"),
          errorMessage: "Stream ended without finish_reason",
        });
      }
      return stream();
    }),
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture instructions",
    tools: [
      {
        name: "fixture",
        description: "Read fixture",
        parameters: { type: "object", properties: {} },
        execute,
      },
    ],
  });
  const retryStates: unknown[] = [];
  const drafts: unknown[] = [];
  const assistantStarts: string[] = [];
  session.subscribe((event) => {
    if (event.type === "model_retry") {
      retryStates.push(session.state.modelRetry);
      drafts.push(session.state.draft);
    } else if (event.type === "message_start" && event.message.role === "assistant") {
      assistantStarts.push(event.message.stopReason);
    }
  });
  try {
    await session.prompt("Read the fixture");
    expect(contexts).toHaveLength(5);
    expect(contexts.slice(2)).toEqual([contexts[1], contexts[1], contexts[1]]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(retryStates).toEqual([1, 2, 3].map((attempt) => ({ attempt, maxRetries: 5 })));
    expect(drafts).toEqual([undefined, undefined, undefined]);
    expect(assistantStarts).toHaveLength(2);
    expect(session.state.modelRetry).toBeUndefined();
    expect(session.sessionManager.getPromptTimings().at(-1)?.modelRetries).toEqual([
      { attempt: 2, maxRetries: 5, messageIndex: 3, partialText: "Interrupted draft" },
      { attempt: 3, maxRetries: 5, messageIndex: 3, partialText: "Second interrupted draft" },
    ]);
    expect(session.state.outcome).toBe("success");
    expect(JSON.stringify(session.state.messages)).not.toContain("Interrupted draft");
  } finally {
    session.dispose();
    await session.flushTrace();
  }
});

function answer(
  content: AssistantMessage["content"] = [{ type: "text", text: "done" }],
  reason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
  return {
    role: "assistant",
    content,
    api: model.api,
    provider: model.provider,
    model: model.id,
    stopReason: reason,
    timestamp: 1,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

function stream(message = answer()) {
  const stream = createAssistantMessageEventStream();

  stream.push({ type: "start", partial: message });
  stream.push({ type: "text_delta", contentIndex: 0, delta: "done", partial: message });

  if (message.stopReason === "error" || message.stopReason === "aborted")
    stream.push({ type: "error", reason: message.stopReason, error: message });
  else stream.push({ type: "done", reason: message.stopReason as "stop", message });

  return stream;
}

function runtime(
  streamSimple: ModelRuntime["streamSimple"],
  checkModel: ModelRuntime["checkModel"] = async () => {},
): ModelRuntime {
  return {
    getModel: (_provider, id) => ({ ...model, id }),
    getModels: () => [model],
    checkModel,
    streamSimple,
  };
}

test("runtime context survives filtered failures and stays out of titles, images and user events", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".runtime-context-test-"));
  const manager = SessionManager.inMemory(root);
  const contexts: Context[] = [];
  const titleContexts: Context[] = [];
  const visibleUsers: unknown[] = [];
  const selected = {
    ...model,
    contextWindow: 32_768,
    input: ["text", "image"] as Array<"text" | "image">,
  };
  const { session } = await createAgentSession({
    cwd: root,
    model: selected,
    modelRuntime: runtime((_model, context) => {
      if (context.systemPrompt?.includes("Name this coding conversation")) {
        titleContexts.push(structuredClone(context));
        return stream(answer());
      }
      contexts.push(structuredClone(context));
      if (contexts.length === 1) {
        return stream({ ...answer(undefined, "error"), errorMessage: "Provider failed" });
      }
      return stream();
    }),
    settingsManager: SettingsManager.inMemory(),
    sessionManager: manager,
    noContextFiles: true,
    systemPrompt: "Custom base",
    title: { mode: "first-prompt" },
  });
  session.subscribe((event) => {
    if (event.type === "message_end" && event.message.role === "user") {
      visibleUsers.push(event.message.content);
    }
  });
  try {
    await expect(session.prompt("First task")).rejects.toThrow("Provider failed");
    await session.waitForTitle();
    await session.setPermissionPreset("workspace-write");
    const content = [
      { type: "text" as const, text: "Explain this image" },
      { type: "image" as const, data: "AAAA", mimeType: "image/png" },
    ];
    await session.prompt(content);
    expect(contexts[1]?.messages).toHaveLength(2);
    expect(contexts[1]?.messages[0]?.content).toBe("First task");
    expect(contexts[1]?.messages[1]?.content).toEqual(content);
    expect(contexts[1]?.systemPrompt).toContain("workspace-write");
    expect(session.modelInputProjection).toEqual({
      historyMessageCount: 3,
      sources: [
        { type: "history", messageIndex: 0 },
        { type: "history", messageIndex: 2 },
      ],
    });
    const projection = session.modelInputProjection!;
    projection.sources[0]!.messageIndex = 100;
    expect(session.modelInputProjection?.sources[0]?.messageIndex).toBe(0);
    expect(contexts[1]?.systemPrompt).not.toBe(contexts[0]?.systemPrompt);
    expect(visibleUsers).toEqual(["First task", content]);
    expect(session.state.messages).toHaveLength(4);
    expect(manager.getRuntimeContexts()).toEqual([]);
    expect(manager.getSystemPromptCheckpoints().map((entry) => entry.messageCount)).toEqual([1, 3]);
    expect(titleContexts).toHaveLength(1);
    expect(JSON.stringify(titleContexts)).not.toContain("Loop runtime context");
    expect(session.state.title?.messageIndices).toEqual([0]);
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
    await rm(root, { recursive: true, force: true });
  }
});

async function setup(
  modelRuntime: ModelRuntime,
  cwd = process.cwd(),
  sessionManager = SessionManager.inMemory(cwd),
) {
  return createAgentSession({
    cwd,
    model,
    modelRuntime,
    sessionManager,
    settingsManager: SettingsManager.inMemory(),
    noContextFiles: true,
  });
}

test("failed and cancelled prompts retain runtime context after model use, excluding preflight failures", async () => {
  let rejectPreflight = false;
  let started = () => {};
  const startedPromise = new Promise<void>((resolve) => {
    started = resolve;
  });
  let failModel = true;
  const { session } = await setup(
    runtime(
      () => {
        if (failModel) {
          throw new Error("Model failed");
        }
        started();
        return createAssistantMessageEventStream();
      },
      async () => {
        if (rejectPreflight) throw new Error("Preflight failed");
      },
    ),
  );
  try {
    rejectPreflight = true;
    await expect(session.prompt("Preflight")).rejects.toThrow("Preflight failed");
    expect(session.sessionManager.getRuntimeContexts()).toEqual([]);
    expect(session.state.promptTimings).toEqual([]);
    rejectPreflight = false;
    await expect(session.prompt("Failure")).rejects.toThrow("Model failed");
    expect(session.modelInputProjection?.historyMessageCount).toBe(1);
    expect(session.state.promptTimings?.[0]?.finishedAt).toBeTypeOf("number");
    expect(session.sessionManager.getSystemPromptCheckpoints()).toHaveLength(1);
    failModel = false;
    const pending = session.prompt("Cancel").catch(() => {});
    await startedPromise;
    await session.abort();
    await pending;
    expect(session.sessionManager.getSystemPromptCheckpoints()).toHaveLength(1);
    expect(session.modelInputProjection?.historyMessageCount).toBe(2);
    expect(session.state.outcome).toBe("cancelled");
    expect(session.state.promptTimings?.at(-1)?.finishedAt).toBeTypeOf("number");
  } finally {
    session.dispose();
    await session.flushTrace();
  }
});

test("oversized prompts reject before dispatch and preserve full input without a host snapshot", async () => {
  let calls = 0;
  const content = "large".repeat(10000);
  const { session } = await setup(
    runtime((_model, context) => {
      calls++;
      expect(context.messages[0]?.content).toBe(content);
      return stream({ ...answer(undefined, "error"), errorMessage: "Provider context limit" });
    }),
  );
  try {
    await expect(session.prompt(content)).rejects.toBeInstanceOf(ContextBudgetExceededError);
    expect(calls).toBe(0);
    expect(session.state.messages).toHaveLength(1);
    expect(session.state.messages[0]?.content).toBe(content);
    expect(session.sessionManager.getRuntimeContexts()).toEqual([]);
    expect(session.state.contextBudget?.fits).toBe(false);
    expect(session.modelInputProjection).toBeUndefined();
    expect(session.state.error).toContain("Context budget exceeded");
    expect(session.state.outcome).toBe("error");
    expect(session.state.isRunning).toBe(false);
  } finally {
    session.dispose();
    await session.flushTrace();
  }
});

test("tool continuations recover with a larger model without replay after summary failure", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-budget-"));
  const manager = await SessionManager.create(dir, join(dir, "sessions"));
  const resultText = "large tool output ".repeat(2000);
  const budgets: ContextBudget[] = [];
  const contexts: Context[] = [];
  let executions = 0;
  let summaries = 0;
  const toolResponse = answer(
    [
      { type: "text", text: "Read the file." },
      { type: "toolCall", id: "read-once", name: "read", arguments: {} },
    ],
    "toolUse",
  );
  toolResponse.usage = {
    input: 120,
    output: 40,
    cacheRead: 80,
    cacheWrite: 20,
    totalTokens: 260,
    reasoning: 10,
    cost: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, total: 10 },
  };
  const session = new AgentSession({
    model,
    modelRuntime: runtime((_model, context, options) => {
      if (context.systemPrompt?.startsWith("Summarize the conversation")) {
        summaries++;
        throw new Error("Summary unavailable");
      }
      contexts.push(structuredClone(context));
      expect(options?.maxTokens).toBe(model.maxTokens);
      return stream(contexts.length === 1 ? toolResponse : answer());
    }),
    sessionManager: manager,
    systemPrompt: "Test",
    tools: [
      {
        name: "read",
        description: "Read",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          executions++;
          return [{ type: "text", text: resultText }];
        },
      },
    ],
  });
  session.subscribe((event) => {
    if (event.type === "context_budget") budgets.push(event.budget);
  });
  try {
    await expect(session.prompt("Read it")).rejects.toBeInstanceOf(ContextBudgetExceededError);
    expect(summaries).toBe(1);
    expect(contexts).toHaveLength(1);
    expect(executions).toBe(1);
    expect(budgets.map((budget) => budget.fits)).toEqual([true, false]);
    expect(budgets[1]!.estimatedInputTokens).toBeGreaterThan(budgets[0]!.estimatedInputTokens);
    expect(session.state.messages).toHaveLength(3);
    const reopened = await SessionManager.open(manager.sessionFile!);
    expect(reopened.messages).toEqual(session.state.messages);
    expect(reopened.messages[1]).toEqual(toolResponse);
    expect(reopened.messages[2]?.content).toEqual([{ type: "text", text: resultText }]);
    await session.setModel({ ...model, contextWindow: 32000 });
    expect(session.state.contextBudget?.contextWindow).toBe(32000);
    expect(session.state.contextBudget?.estimatedInputTokens).toBeGreaterThan(0);
    expect(session.modelInputProjection).toBeUndefined();
    await session.prompt("Continue from the saved result");
    expect(contexts).toHaveLength(2);
    expect(contexts[1]?.messages[2]?.content).toEqual([{ type: "text", text: resultText }]);
    expect(executions).toBe(1);
    expect(session.state.contextBudget?.fits).toBe(true);
    const stateBudget = session.state.contextBudget!;
    stateBudget.estimatedInputTokens = 0;
    expect(session.state.contextBudget?.estimatedInputTokens).toBeGreaterThan(0);
  } finally {
    session.dispose();
    await session.flushTrace();
    await rm(dir, { recursive: true, force: true });
  }
});

test("provider failures below the local estimate retain native actual usage and history", async () => {
  const response = {
    ...answer(undefined, "error"),
    errorMessage: "Provider context limit",
    usage: { ...answer().usage, input: 500, output: 20, cacheRead: 50, totalTokens: 570 },
  };
  const { session } = await setup(runtime(() => stream(response)));
  try {
    await expect(session.prompt("Short prompt")).rejects.toThrow("Provider context limit");
    expect(session.state.contextBudget?.fits).toBe(true);
    expect(session.state.messages[1]).toEqual(response);
    expect(session.sessionManager.messages[1]).toEqual(response);
  } finally {
    session.dispose();
    await session.flushTrace();
  }
});

test("two prompts create fresh Agents, preserve complete tool history and commit once per activity", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-session-"));
  const contexts: Context[] = [];
  const signals: AbortSignal[] = [];
  const manager = await SessionManager.create(dir, join(dir, "sessions"));
  const { session } = await setup(
    runtime((_model, context, options) => {
      contexts.push(structuredClone(context));
      signals.push(options!.signal!);

      return stream(
        contexts.length === 1
          ? answer(
              [
                {
                  type: "toolCall",
                  id: "write-1",
                  name: "write",
                  arguments: { path: "config.txt", content: "saved" },
                },
              ],
              "toolUse",
            )
          : answer(),
      );
    }),
    dir,
    manager,
  );
  const events: string[] = [];
  let fileDuringRun = "";

  await session.setPermissionPreset("workspace-write");

  session.subscribe((event) => {
    events.push(event.type);

    if (event.type === "message_update") {
      expect(session.state.draft).toBeDefined();
      expect(session.sessionManager.messages).toHaveLength(
        contexts.length === 1 ? 0 : contexts.length === 2 ? 3 : 4,
      );
    }
  });
  session.subscribe(async (event) => {
    if (event.type === "tool_execution_start")
      fileDuringRun = await readFile(manager.sessionFile!, "utf8");
  });

  try {
    await session.prompt("same input");
    await session.prompt("same input");

    expect(await readFile(join(dir, "config.txt"), "utf8")).toBe("saved");
    expect(contexts.map((context) => context.messages.length)).toEqual([1, 3, 5]);
    expect(contexts[1].messages[2]).toMatchObject({
      role: "toolResult",
      toolCallId: "write-1",
      toolName: "write",
      isError: false,
    });
    const toolNames = contexts.map((context) => context.tools?.map((tool) => tool.name));
    expect(toolNames[0]).toEqual(expect.arrayContaining(["read", "search", "bash", "write"]));
    expect(toolNames).toEqual(contexts.map(() => toolNames[0]));
    const prompts = contexts.map((context) =>
      context.systemPrompt?.replace(/<skills>[\s\S]*?<\/skills>/g, ""),
    );
    expect(prompts).toEqual(contexts.map(() => prompts[0]));
    expect(signals[0]).toBe(signals[1]);
    expect(signals.every((signal) => signal && !signal.aborted)).toBe(true);
    expect(signals[0]).not.toBe(signals[2]);
    expect(fileDuringRun.trim().split("\n")).toHaveLength(1);
    expect(events.filter((type) => type === "agent_settled")).toHaveLength(2);
    expect(session.state.messages).toHaveLength(6);
    expect(session.state.draft).toBeUndefined();
    expect(session.state.listenerErrors).toEqual([]);
    expect((await SessionManager.open(manager.sessionFile!)).messages).toEqual(
      session.state.messages,
    );
  } finally {
    session.dispose();
    await session.flushTrace();
    await rm(dir, { recursive: true, force: true });
  }
});

test("model configuration locks against prompts and preserves selection on authentication failure", async () => {
  let release!: () => void;
  let checking = false;
  const requested: string[] = [];
  const { session } = await setup(
    runtime(
      (selected) => {
        requested.push(selected.id);
        return stream();
      },
      async (selected) => {
        if (selected.id === "invalid") throw new Error("Missing auth");

        if (selected.id === "other" && !checking) {
          checking = true;
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
      },
    ),
  );

  await expect(session.setModel({ ...model, id: "invalid" })).rejects.toThrow("Missing auth");
  expect(session.model.id).toBe("test");

  const changing = session.setModel({ ...model, id: "other" });

  expect(checking).toBe(true);
  await expect(session.prompt("busy")).rejects.toThrow("already running");
  expect(() => session.dispose()).toThrow("already running");
  release();
  await changing;

  expect(session.sessionManager.getHeader().model?.id).toBe("other");
  await expect(session.setModel(model, { persist: true })).rejects.toThrow("not supported");
  await session.prompt("next");
  expect(requested).toEqual(["other"]);
  session.dispose();
  await session.flushTrace();
  await expect(session.prompt("disposed")).rejects.toThrow("disposed");
});

test("cancelling asynchronous preflight prevents model execution and emits one settled event", async () => {
  let checks = 0;
  let release!: () => void;
  let requests = 0;
  const { session } = await setup(
    runtime(
      () => {
        requests++;
        return stream();
      },
      async () => {
        if (++checks > 1)
          await new Promise<void>((resolve) => {
            release = resolve;
          });
      },
    ),
  );
  let settled = 0;

  session.subscribe((event) => {
    if (event.type === "agent_settled") settled++;
  });

  const running = session.prompt("wait");
  const rejected = running.catch((error: Error) => error.message);
  const aborting = session.abort();

  await expect(session.prompt("busy")).rejects.toThrow("already running");
  release();
  await aborting;

  expect(await rejected).toBe("Run cancelled");
  expect(requests).toBe(0);
  expect(settled).toBe(1);
  expect(session.state.messages).toEqual([]);
  expect(session.state.outcome).toBe("cancelled");
  session.dispose();
  await session.flushTrace();
});

test.each(["error", "aborted", "length"] as const)(
  "model %s is saved and rejected; listener errors do not stop cleanup",
  async (reason) => {
    let requests = 0;
    const { session } = await setup(
      runtime(() => stream(++requests === 1 ? answer(undefined, reason) : answer())),
    );

    session.subscribe(() => {
      throw new Error("UI failed");
    });
    session.subscribe(async () => {
      throw new Error("Async UI failed");
    });

    await expect(session.prompt("first")).rejects.toThrow();
    expect(session.state.messages).toHaveLength(2);
    expect(session.isRunning).toBe(false);
    expect(session.state.unread).toBe(true);
    expect(session.state.listenerErrors.length).toBeGreaterThan(0);
    await session.prompt("continue");
    expect(session.state.messages).toHaveLength(4);
    session.dispose();
    await session.flushTrace();
  },
);

test("save failure retains pending history, blocks new work and flush never reruns tools", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-save-"));
  const store = join(dir, "sessions");
  const manager = await SessionManager.create(dir, store);
  let requests = 0;
  const { session } = await setup(
    runtime(() => {
      requests++;
      return stream();
    }),
    dir,
    manager,
  );
  const before = await readFile(manager.sessionFile!, "utf8");

  await rename(store, store + "-old");
  await writeFile(store, "blocks directory");

  try {
    await expect(session.prompt("save")).rejects.toThrow();
    expect(session.state.hasPendingSave).toBe(true);
    expect(session.state.unread).toBe(true);
    expect(manager.getSystemPromptCheckpoints()).toHaveLength(1);
    expect(session.state.messages).toHaveLength(2);
    expect(await readFile(join(store + "-old", manager.getSessionId(), "meta.json"), "utf8")).toBe(
      before,
    );
    await expect(session.prompt("blocked")).rejects.toThrow("Pending session save");
    expect(() => session.dispose()).toThrow("Pending session save");
    await rm(store);
    await rename(store + "-old", store);
    await session.flush();
    expect(requests).toBe(1);
    expect(session.state.hasPendingSave).toBe(false);
    expect((await SessionManager.open(manager.sessionFile!)).unread).toBe(true);
    expect((await SessionManager.open(manager.sessionFile!)).messages).toHaveLength(2);
    expect((await SessionManager.open(manager.sessionFile!)).getRuntimeContexts()).toEqual(
      manager.getRuntimeContexts(),
    );
    session.dispose();
    await session.flushTrace();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("cancelled tool batches save matching results and a fresh Agent resumes without replay", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-cancel-tools-"));
  const manager = await SessionManager.create(dir, join(dir, "sessions"));
  let requests = 0;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const { session } = await setup(
    runtime((_model, context) => {
      if (++requests === 1)
        return stream(
          answer(
            [
              { type: "toolCall", id: "wait", name: "bash", arguments: { command: "sleep 20" } },
              {
                type: "toolCall",
                id: "skip",
                name: "write",
                arguments: { path: "never.txt", content: "never" },
              },
            ],
            "toolUse",
          ),
        );

      expect(
        context.messages
          .filter((message) => message.role === "toolResult")
          .map((message) => [message.toolCallId, message.isError]),
      ).toEqual([
        ["wait", true],
        ["skip", true],
      ]);

      return stream();
    }),
    dir,
    manager,
  );

  session.subscribe((event) => {
    if (event.type === "tool_execution_start") started();
  });

  try {
    const rejected = session.prompt("tools").catch((error: Error) => error.message);

    await ready;
    await session.abort();
    expect(await rejected).toContain("cancel");
    expect(requests).toBe(1);
    expect(await existsSync(join(dir, "never.txt"))).toBe(false);
    expect((await SessionManager.open(manager.sessionFile!)).messages).toHaveLength(4);
    await session.prompt("resume");
    expect(requests).toBe(2);
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
    await rm(dir, { recursive: true, force: true });
  }
});

test("execution and storage failures are both reported without losing the snapshot", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-both-errors-"));
  const store = join(dir, "sessions");
  const manager = await SessionManager.create(dir, store);
  const { session } = await setup(
    runtime(() => stream(answer(undefined, "length"))),
    dir,
    manager,
  );

  await rename(store, store + "-old");
  await writeFile(store, "blocks directory");

  try {
    const failure = await session.prompt("fail").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toHaveLength(2);
    expect((failure as AggregateError).message).toContain("truncated");
    expect(session.state.hasPendingSave).toBe(true);
    await rm(store);
    await rename(store + "-old", store);
    await session.flush();
    expect((await SessionManager.open(manager.sessionFile!)).messages).toHaveLength(2);
    session.dispose();
    await session.flushTrace();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("effort persists with the session, reaches every model call and rejects unsupported or busy changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-effort-"));
  const thinking = {
    ...model,
    reasoning: true,
    thinkingLevelMap: { off: null, minimal: null, xhigh: "xhigh" },
  };
  const requested: (string | undefined)[] = [];
  const manager = await SessionManager.create(dir, join(dir, "sessions"));
  let release!: () => void;
  let pause = false;
  const models: ModelRuntime = {
    getModel: (_provider, id) => (id === model.id ? thinking : undefined),
    getModels: () => [thinking],
    checkModel: async () => {
      if (pause)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
    },
    streamSimple: (_model, _context, options) => {
      requested.push(options?.reasoning);
      return stream();
    },
  };
  try {
    const options = {
      cwd: dir,
      model: thinking,
      modelRuntime: models,
      sessionManager: manager,
      noContextFiles: true,
      settingsManager: SettingsManager.inMemory(),
      tools: [],
    };
    const { session } = await createAgentSession(options);
    expect(session.effort).toBe("default");
    await expect(session.setModel(thinking, { effort: "off" })).rejects.toThrow(
      "Unsupported model effort",
    );
    await session.setModel(thinking, { effort: "high" });
    await session.prompt("test");
    expect(requested).toEqual(["high"]);
    session.dispose();
    await session.flushTrace();
    const restoredManager = await SessionManager.open(manager.sessionFile!);
    expect(restoredManager.getHeader().model?.effort).toBe("high");
    const { session: restored } = await createAgentSession({
      ...options,
      model: undefined,
      sessionManager: restoredManager,
    });
    expect(restored.effort).toBe("high");
    pause = true;
    const changing = restored.setModel(thinking, { effort: "low" });
    await expect(restored.prompt("blocked")).rejects.toThrow("already running");
    release();
    await changing;
    pause = false;
    await restored.prompt("next");
    expect(requested).toEqual(["high", "low"]);
    const messages = restored.state.messages;
    await restored.setModel(model);
    expect(restored.effort).toBe("default");
    expect(restored.state.messages).toEqual(messages);
    await expect(restored.setModel(model, { effort: "high" })).rejects.toThrow(
      "Unsupported model effort",
    );
    restored.dispose();
    await restored.flushTrace();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("prompt wall time ends before saving, survives restore and is absent from model messages", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".prompt-duration-test-"));
  const manager = await SessionManager.create(dir, dir);
  let now = 1000;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  const commit = vi.spyOn(manager, "commit").mockImplementation(async (...args) => {
    now = 60000;
    await SessionManager.prototype.commit.apply(manager, args);
  });
  const { session } = await setup(
    runtime(() => {
      now = 30000;
      return stream();
    }),
    dir,
    manager,
  );
  const events: unknown[] = [];
  session.subscribe((event) => {
    if (event.type === "prompt_timing") events.push(event.timing);
  });
  try {
    await session.prompt("Request");
    expect(events).toMatchObject([
      { userMessageIndex: 0, startedAt: 1000 },
      { userMessageIndex: 0, startedAt: 1000, finishedAt: 30000 },
    ]);
    const restored = await SessionManager.open(manager.sessionFile!);
    expect(restored.getPromptTimings()).toEqual([events[1]]);
    expect(session.state.promptTimings).toEqual(restored.getPromptTimings());
    expect(JSON.stringify(restored.messages)).not.toContain("finishedAt");
  } finally {
    session.dispose();
    await session.flushTrace();
    clock.mockRestore();
    commit.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("MCP calls follow live session permissions across preset changes", async () => {
  for (const [preset, count] of [
    ["danger-full-access", 1],
    ["workspace-write", 0],
    ["read-only", 0],
  ] as const) {
    const directory = await mkdtemp(join(tmpdir(), "loop-mcp-session-permissions-"));
    const call = vi.fn(async () => [{ type: "text" as const, text: "synthetic MCP result" }]);
    const manager = new McpManager(join(directory, "mcp.json"), async () => ({
      tools: [{ name: "example", inputSchema: { type: "object" } }],
      call,
      refresh: async () => [],
      close: async () => {},
    }));
    const { session } = await createAgentSession({
      cwd: directory,
      agentDir: directory,
      sessionManager: SessionManager.inMemory(directory),
      settingsManager: SettingsManager.inMemory(),
      noContextFiles: true,
      tools: ["read"],
      model,
      mcpManager: manager,
      permissionPreset: preset,
      modelRuntime: runtime((_model, context) => {
        const external = context.tools?.find((tool) => tool.name === "codemode");
        return stream(
          context.messages.at(-1)?.role === "user" && external
            ? answer(
                [
                  {
                    type: "toolCall",
                    id: "call",
                    name: external.name,
                    arguments: {
                      code: 'const found = await searchTools("example"); text(await tools[found[0].name]({}));',
                    },
                  },
                ],
                "toolUse",
              )
            : answer(),
        );
      }),
    });
    try {
      await manager.save(
        {
          id: "example",
          name: "Example",
          enabled: true,
          transport: "stdio",
          command: "synthetic-command",
          args: [],
          env: [],
          envVars: [],
          cwd: "",
        },
        true,
      );
      await vi.waitFor(() => expect(manager.tools(directory)).toHaveLength(1));
      await session.prompt("Use the example MCP tool");
      expect(call).toHaveBeenCalledTimes(count);
      await session.setPermissionPreset("danger-full-access");
      await session.prompt("Call the example MCP tool again");
      expect(call).toHaveBeenCalledTimes(count + 1);
      await session.setPermissionPreset("read-only");
      await session.prompt("Call the example MCP tool after restricting permissions");
      expect(call).toHaveBeenCalledTimes(count + 1);
    } finally {
      await session.abort();
      session.dispose();
      await session.flushTrace();
      await manager.close();
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test("explicit and automatic skills preserve instructions in durable history without eager body injection", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-skill-session-"));
  const skills = new SkillManager(join(root, "personal"), join(root, "shared"));
  let session: AgentSession | undefined;
  const requests: Context[] = [];
  try {
    const directory = join(root, ".agents/skills/example");
    await mkdir(directory, { recursive: true });
    const path = join(directory, "SKILL.md");
    await writeFile(
      path,
      "---\nname: example\ndescription: Review source\n---\nUnique original instructions.",
    );
    await skills.refresh(root);
    const skill = skills.view(root).skills[0]!;
    const storage = await SessionManager.create(root, join(root, "sessions"));
    const selected = { ...model, contextWindow: 32000 };
    const result = await createAgentSession({
      cwd: root,
      agentDir: join(root, "personal"),
      model: selected,
      modelRuntime: runtime((_model, context) => {
        requests.push(structuredClone(context));
        if (requests.length === 1)
          return stream(
            answer(
              [
                {
                  type: "toolCall",
                  id: "load",
                  name: "load_skill",
                  arguments: { handle: skill.handle },
                },
              ],
              "toolUse",
            ),
          );
        return stream();
      }),
      skillManager: skills,
      sessionManager: storage,
      settingsManager: SettingsManager.inMemory(),
      noContextFiles: true,
      tools: [],
      systemPrompt: "Base",
    });
    session = result.session;
    await skills.refresh(session.sessionManager.getCwd());
    await session.prompt("Review the source");
    expect(requests[0]?.systemPrompt).toContain("Base\n\n<cwd>");
    expect(requests[0]?.systemPrompt).toContain("<tool_usage>");
    expect(requests[0]?.systemPrompt).toContain('["request_user_input","load_skill"]');
    expect(requests[0]?.systemPrompt).not.toContain("- load_skill:");
    expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual([
      "request_user_input",
      "load_skill",
    ]);
    expect(requests[0]?.systemPrompt).toContain("<skills>\nSkills provide task-specific");
    expect(requests[0]?.systemPrompt).toContain(
      "- " + skill.handle + " (example, project): Review source",
    );
    expect(requests[0]?.systemPrompt).toContain("</skills>");
    expect(JSON.stringify(requests[0]?.messages)).not.toContain("Available skills (host-provided)");
    expect(requests[1]?.systemPrompt).toBe(requests[0]?.systemPrompt);
    expect(JSON.stringify(requests[0])).not.toContain("Unique original instructions");
    expect(JSON.stringify(requests[1])).toContain("Unique original instructions");
    expect(session.state.messages.some((message) => message.role === "toolResult")).toBe(true);
    await session.prompt("Use this skill", { skills: [skill.id] });
    expect(session.state.messages[4]?.content).toBe("Use this skill");
    expect(requests.at(-1)?.messages[4]?.content).toBe(
      session.sessionManager.getRuntimeContexts()[0]!.content + "\n\nUse this skill",
    );
    await session.prompt("Use this skill again", { skills: [skill.id] });
    const loaded = session.state.skillLoads!;
    expect(loaded.map((row) => row.userTurn)).toEqual([1, 2]);
    expect(session.modelInputProjection?.skillExpansions).toEqual([
      {
        snapshotIndex: 0,
        messageIndex: 4,
        skills: [{ id: skill.id, revision: loaded[0]!.skills[0]!.revision }],
      },
      {
        snapshotIndex: 1,
        messageIndex: 6,
        skills: [{ id: skill.id, revision: loaded[1]!.skills[0]!.revision }],
      },
    ]);
    await writeFile(
      path,
      "---\nname: example\ndescription: Review updated source\n---\nUpdated instructions.",
    );
    const restored = await SessionManager.open(storage.sessionFile!);
    expect(restored.getRuntimeContexts().filter((row) => row.skills?.length)).toHaveLength(2);
    expect(JSON.stringify(restored.getRuntimeContexts())).toContain("Unique original instructions");
    expect(JSON.stringify(restored.getRuntimeContexts())).not.toContain("Updated instructions");
    expect(JSON.stringify(restored.getRuntimeContexts())).not.toContain(
      "Available skills (host-provided)",
    );
    await skills.refresh(session.sessionManager.getCwd());
    await session.prompt("Use the latest catalog");
    expect(requests.at(-1)?.systemPrompt).toContain("Review updated source");
    expect(requests.at(-1)?.systemPrompt).not.toContain("Updated instructions.");
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain("Unique original instructions");
    await skills.toggle(root, skill.id, false);
    await expect(session.validateSkillSelection([skill.id])).rejects.toThrow("unavailable");
    await session.prompt("Check disabled availability");
    expect(requests.at(-1)?.systemPrompt).not.toContain("- " + skill.handle + " (");
    expect(requests.at(-1)?.systemPrompt).toContain("No skills are currently available");
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain("Unique original instructions");
  } finally {
    session?.dispose();
    await session?.flushTrace();
    await skills.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("steer waits for the whole tool batch and follow-ups retain FIFO order", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const order: string[] = [];
  let calls = 0;
  const signals: Array<AbortSignal | undefined> = [];
  let settled = 0;
  const session = new AgentSession({
    model,
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture",
    tools: [
      {
        name: "fixture",
        description: "Fixture",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          order.push("tool");
          if (order.length === 1) {
            entered.resolve();
            await release.promise;
          }
          return [{ type: "text", text: "result" }];
        },
      },
    ],
    modelRuntime: runtime((_model, context, options) => {
      signals.push(options?.signal);
      calls++;
      if (calls === 1)
        return stream(
          answer(
            [
              { type: "toolCall", id: "one", name: "fixture", arguments: {} },
              { type: "toolCall", id: "two", name: "fixture", arguments: {} },
            ],
            "toolUse",
          ),
        );
      order.push(
        String(context.messages.filter((message) => message.role === "user").at(-1)?.content),
      );
      return stream();
    }),
  });
  session.subscribe((event) => {
    if (event.type === "agent_settled") settled++;
  });
  try {
    const running = session.prompt("original");
    await entered.promise;
    session.enqueue("later", { id: "a" });
    session.enqueue("steer", { id: "b" });
    session.steerQueued("b");
    release.resolve();
    await running;
    await session.waitForIdle();
    expect(settled).toBe(1);
    expect(new Set(signals).size).toBe(1);
    expect(session.state.promptTimings).toHaveLength(3);
    expect(order).toEqual(["tool", "tool", "steer", "later"]);
    expect(session.state.queue).toEqual([]);
    expect(
      session.state.messages
        .filter((message) => message.role === "user")
        .map((message) => message.content),
    ).toEqual(["original", "steer", "later"]);
  } finally {
    release.resolve();
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("atomic steering is visible before idle scheduling and preserves stopped continuation", async () => {
  const entered = Promise.withResolvers<void>();
  let requests = 0;
  const inputs: string[][] = [];
  const session = new AgentSession({
    model,
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      requests++;
      inputs.push(
        context.messages
          .filter((message) => message.role === "user")
          .map((message) => String(message.content)),
      );
      if (requests === 2) {
        entered.resolve();
        return new Promise(() => {});
      }
      return stream();
    }),
  });
  const observed: boolean[] = [];
  session.subscribe((event) => {
    if (event.type === "queue_changed") {
      const item = session.state.queue?.find((item) => item.id === "correction");
      if (item) observed.push(item.steering);
    }
  });
  try {
    session.enqueue("initial direction", { id: "correction", steering: true });
    await session.waitForIdle();
    expect(observed.length).toBeGreaterThan(0);
    expect(observed.every(Boolean)).toBe(true);
    const running = session.prompt("original task").catch(() => {});
    await entered.promise;
    await session.abort();
    await running;
    expect(session.state.canResume).toBe(true);
    session.enqueue("additional task", { id: "later" });
    session.enqueue("correct the direction", { id: "adjustment", steering: true });
    expect(session.state.canResume).toBe(true);
    expect(session.isRunning).toBe(false);
    expect(requests).toBe(2);
    expect(session.state.queue?.map(({ id, steering }) => ({ id, steering }))).toEqual([
      { id: "later", steering: false },
      { id: "adjustment", steering: true },
    ]);
    await session.resume();
    await session.waitForIdle();
    expect(inputs[2]?.at(-1)).toBe("correct the direction");
    expect(inputs[3]?.at(-1)).toBe("additional task");
    expect(session.state.canResume).toBe(false);
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("stop preserves queue and resume uses committed results without duplicate input or tools", async () => {
  const entered = Promise.withResolvers<void>();
  let requests = 0;
  let tools = 0;
  const session = new AgentSession({
    model,
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture",
    tools: [
      {
        name: "fixture",
        description: "Fixture",
        parameters: { type: "object", properties: {} },
        execute: () => {
          tools++;
          return [{ type: "text", text: "completed" }];
        },
      },
    ],
    modelRuntime: runtime(async (_model, context) => {
      requests++;
      if (requests === 1)
        return stream(
          answer([{ type: "toolCall", id: "done", name: "fixture", arguments: {} }], "toolUse"),
        );
      if (requests === 2) {
        entered.resolve();
        return new Promise(() => {});
      }
      if (requests === 3)
        expect(
          context.messages.some(
            (message) => message.role === "toolResult" && message.toolCallId === "done",
          ),
        ).toBe(true);
      return stream();
    }),
  });
  try {
    const running = session.prompt("original");
    const failed = running.catch(() => {});
    await entered.promise;
    session.enqueue("queued", { id: "q" });
    await session.abort();
    await failed;
    expect(session.state.canResume).toBe(true);
    expect(session.state.queue?.map((item) => item.id)).toEqual(["q"]);
    expect(requests).toBe(2);
    expect(tools).toBe(1);
    await session.resume();
    await session.waitForIdle();
    expect(tools).toBe(1);
    expect(requests).toBe(4);
    expect(
      session.state.messages
        .filter((message) => message.role === "user")
        .map((message) => message.content),
    ).toEqual(["original", "queued"]);
    expect(session.state.canResume).toBe(false);
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("repeated stop and resume retain streamed text and independent durable attempt timings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-stopped-response-"));
  const manager = SessionManager.draft(directory, join(directory, "history"));
  let calls = 0;
  let visible = Promise.withResolvers<void>();
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Fixture",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      calls++;
      expect(context.messages.filter((message) => message.role === "user")).toHaveLength(1);
      expect(
        context.messages.some(
          (message) => message.role === "assistant" && message.stopReason === "aborted",
        ),
      ).toBe(false);
      if (calls === 3) return stream(answer([{ type: "text", text: "Completed response" }]));
      const native = createAssistantMessageEventStream();
      const partial = answer([{ type: "text", text: "Partial attempt " + calls }]);
      native.push({ type: "start", partial });
      native.push({
        type: "text_delta",
        contentIndex: 0,
        delta: "Partial attempt " + calls,
        partial,
      });
      return native;
    }),
  });
  session.subscribe((event) => {
    if (event.type === "message_update") visible.resolve();
  });
  try {
    let running = session.prompt("Request").catch(() => {});
    for (const attempt of [1, 2]) {
      await visible.promise;
      await session.abort();
      await running;
      expect(session.state.messages.at(-1)).toMatchObject({
        role: "assistant",
        stopReason: "aborted",
        content: [{ type: "text", text: "Partial attempt " + attempt }],
      });
      expect(session.state.promptTimings).toHaveLength(attempt);
      expect(session.state.promptTimings?.at(-1)).toMatchObject({
        userMessageIndex: 0,
        messageStartIndex: attempt,
        messageEndIndex: attempt + 1,
        stopped: true,
      });
      const reopened = await SessionManager.open(manager.sessionFile!);
      expect(reopened.messages).toEqual(session.state.messages);
      expect(reopened.getPromptTimings()).toEqual(session.state.promptTimings);
      visible = Promise.withResolvers<void>();
      if (attempt === 1) running = session.resume().catch(() => {});
    }
    await session.resume();
    expect(session.state.messages.filter((message) => message.role === "user")).toHaveLength(1);
    expect(session.state.promptTimings).toHaveLength(3);
    expect(session.state.promptTimings?.at(-1)).toMatchObject({
      messageStartIndex: 3,
      messageEndIndex: 4,
      stopped: false,
    });
    expect(new Set(session.state.promptTimings?.map((timing) => timing.id)).size).toBe(3);
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
    await rm(directory, { recursive: true, force: true });
  }
});

test("stopping in preflight retains input for resume and leaves queued work paused", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let checks = 0;
  let calls = 0;
  const session = new AgentSession({
    model,
    modelRuntime: runtime(
      () => {
        calls++;
        return stream();
      },
      async () => {
        if (++checks === 1) {
          entered.resolve();
          await release.promise;
        }
      },
    ),
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture",
    tools: [],
  });
  try {
    const running = session.prompt("initial").catch(() => {});
    await entered.promise;
    session.enqueue("queued", { id: "q" });
    const stopping = session.abort();
    release.resolve();
    await stopping;
    await running;
    expect(session.state.messages).toEqual([]);
    expect(session.state.canResume).toBe(true);
    expect(calls).toBe(0);
    await session.resume();
    await session.waitForIdle();
    expect(
      session.state.messages
        .filter((message) => message.role === "user")
        .map((message) => message.content),
    ).toEqual(["initial", "queued"]);
    expect(calls).toBe(2);
  } finally {
    release.resolve();
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("queue survives a stopped run's save failure and resume remains blocked until flush", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-queue-save-"));
  const store = join(directory, "sessions");
  const manager = await SessionManager.create(directory, store);
  const entered = Promise.withResolvers<void>();
  let calls = 0;
  const session = new AgentSession({
    model,
    modelRuntime: runtime(() => {
      if (++calls === 1) {
        entered.resolve();
        return createAssistantMessageEventStream();
      }
      return stream();
    }),
    sessionManager: manager,
    systemPrompt: "Fixture",
    tools: [],
  });
  try {
    const running = session.prompt("original").catch(() => {});
    await entered.promise;
    session.enqueue("queued", { id: "q" });
    await session.waitForTitle();
    await session.flushTrace();
    await rename(store, store + "-old");
    await writeFile(store, "blocked");
    await session.abort();
    await running;
    expect(session.state.hasPendingSave).toBe(true);
    expect(session.state.canResume).toBe(true);
    expect(session.state.queue?.map((item) => item.id)).toEqual(["q"]);
    expect(() => session.resume()).toThrow("Pending session save");
    expect(() => session.steerQueued("q")).toThrow("Pending session save");
    await rm(store);
    await rename(store + "-old", store);
    await session.flush();
    expect(calls).toBe(1);
    expect(session.state.queue).toHaveLength(1);
    await session.resume();
    await session.waitForIdle();
    expect(calls).toBe(3);
    const restored = await SessionManager.open(manager.sessionFile!);
    expect(
      restored.messages
        .filter((message) => message.role === "user")
        .map((message) => message.content),
    ).toEqual(["original", "queued"]);
    expect(restored.getPromptTimings()).toHaveLength(3);
  } finally {
    await session.abort();
    if (!session.state.hasPendingSave) {
      session.dispose();
      await session.flushTrace();
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test("saving a bypassed edit appends it without interrupting the active later message", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const laterEntered = Promise.withResolvers<void>();
  const laterRelease = Promise.withResolvers<void>();
  const seen: unknown[] = [];
  const session = new AgentSession({
    model,
    modelRuntime: runtime(async (_model, context) => {
      seen.push(context.messages.filter((message) => message.role === "user").at(-1)?.content);
      if (seen.length === 1) {
        entered.resolve();
        await release.promise;
      }
      if (seen.length === 2) {
        laterEntered.resolve();
        await laterRelease.promise;
      }
      return stream();
    }),
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture",
    tools: [],
  });
  try {
    const running = session.prompt("original");
    await entered.promise;
    session.enqueue("editing", { id: "held" });
    session.enqueue("later", { id: "later" });
    session.enqueue("remaining", { id: "remaining" });
    session.beginQueuedEdit("held");
    release.resolve();
    await laterEntered.promise;
    expect(seen).toEqual(["original", "later"]);
    expect(session.state.queue).toMatchObject([{ id: "held", editing: true }, { id: "remaining" }]);
    session.enqueue("newer", { id: "newer" });
    session.editQueued("held", "saved");
    expect(session.state.queue?.map((item) => item.id)).toEqual(["remaining", "newer", "held"]);
    expect(seen).toEqual(["original", "later"]);
    laterRelease.resolve();
    await running;
    await session.waitForIdle();
    expect(seen).toEqual(["original", "later", "remaining", "newer", "saved"]);
    expect(session.state.queue).toEqual([]);
  } finally {
    release.resolve();
    laterRelease.resolve();
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("failed queued input preparation retains its item and the prior task's saved history", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const session = new AgentSession({
    model,
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture",
    tools: [],
    modelRuntime: runtime(async () => {
      entered.resolve();
      await release.promise;
      return stream();
    }),
  });
  try {
    const running = session.prompt("initial");
    await entered.promise;
    session.enqueue("requires a skill", { id: "pending", skills: ["a".repeat(24)] });
    release.resolve();
    await expect(running).rejects.toThrow("Skills are unavailable");
    expect(session.state.queue?.map((item) => item.id)).toEqual(["pending"]);
    expect(session.sessionManager.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
    ]);
    expect(session.state.promptTimings).toHaveLength(1);
  } finally {
    release.resolve();
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("a boundary save failure retains steering and prevents another model request", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const manager = SessionManager.inMemory();
  let requests = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Fixture",
    tools: [],
    modelRuntime: runtime(async () => {
      requests++;
      entered.resolve();
      await release.promise;
      return stream();
    }),
  });
  const commit = vi.spyOn(manager, "commit").mockRejectedValue(new Error("checkpoint failed"));
  try {
    const running = session.prompt("initial");
    await entered.promise;
    session.enqueue("steer", { id: "retained" });
    session.steerQueued("retained");
    release.resolve();
    await expect(running).rejects.toThrow("checkpoint failed");
    expect(requests).toBe(1);
    expect(session.state.queue).toMatchObject([{ id: "retained", steering: true }]);
  } finally {
    commit.mockRestore();
    release.resolve();
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("idle queue preparation can stop and resume without removing or duplicating its input", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let checks = 0;
  let requests = 0;
  const session = new AgentSession({
    model,
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture",
    tools: [],
    modelRuntime: runtime(
      () => {
        requests++;
        return stream();
      },
      async () => {
        if (++checks === 1) {
          entered.resolve();
          await release.promise;
        }
      },
    ),
  });
  try {
    session.enqueue("queued", { id: "held" });
    await entered.promise;
    const stopping = session.abort();
    release.resolve();
    await stopping;
    expect(session.state.queue?.map((item) => item.id)).toEqual(["held"]);
    expect(session.state.canResume).toBe(true);
    expect(session.state.messages).toEqual([]);
    await session.resume();
    expect(requests).toBe(1);
    expect(session.state.queue).toEqual([]);
    expect(session.state.promptTimings).toMatchObject([
      { userMessageIndex: 0, messageStartIndex: 1 },
    ]);
    expect(session.state.messages.filter((message) => message.role === "user")).toMatchObject([
      { content: "queued" },
    ]);
  } finally {
    release.resolve();
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("stop during queue acceptance retains the selected input for exactly one resume", async () => {
  let requests = 0;
  const session = new AgentSession({
    model,
    sessionManager: SessionManager.inMemory(),
    systemPrompt: "Fixture",
    tools: [],
    modelRuntime: runtime(() => {
      requests++;
      return stream();
    }),
  });
  const detach = session.subscribe((event) => {
    if (event.type === "queue_changed" && session.isRunning && !session.state.queue?.length)
      void session.abort();
  });
  try {
    session.enqueue("queued", { id: "selected" });
    await session.waitForIdle();
    expect(requests).toBe(0);
    expect(session.state.canResume).toBe(true);
    expect(session.state.messages).toEqual([]);
    detach();
    await session.resume();
    expect(requests).toBe(1);
    expect(session.state.messages.filter((message) => message.role === "user")).toMatchObject([
      { content: "queued" },
    ]);
  } finally {
    detach();
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("user input blocks model continuation in full access and persists the exact answer", async () => {
  let calls = 0;
  const ready = Promise.withResolvers<void>();
  const options = {
    model,
    modelRuntime: runtime((_model, context) => {
      calls++;
      expect(context.tools?.some((tool) => tool.name === "request_user_input")).toBe(true);
      return stream(
        calls === 1
          ? answer(
              [
                {
                  type: "toolCall",
                  id: "question-call",
                  name: "request_user_input",
                  arguments: { questions: [{ title: "Which strategy?" }] },
                },
              ],
              "toolUse",
            )
          : answer(),
      );
    }),
    noContextFiles: true,
    settingsManager: SettingsManager.inMemory(),
    sessionManager: SessionManager.inMemory(),
    tools: [],
    permissionPreset: "danger-full-access" as const,
  };
  const { session } = await createAgentSession(options);
  session.registerUserInputHandler(() => {
    ready.resolve();
  });
  try {
    const running = session.prompt("Choose a strategy");
    await ready.promise;
    expect(calls).toBe(1);
    expect(session.state.pendingApprovals).toEqual([]);
    const request = session.state.pendingUserInputs![0]!;
    expect(
      session.respondToUserInput({
        ...request,
        answers: [{ questionId: "question-1", type: "text", text: "Use the simple approach" }],
      }),
    ).toBe(true);
    await running;
    expect(calls).toBe(2);
    const result = session.sessionManager.messages.find((message) => message.role === "toolResult");
    expect(result).toMatchObject({ toolCallId: "question-call", isError: false });
    expect(JSON.stringify(result)).toContain("Use the simple approach");
    expect(session.state.pendingUserInputs).toEqual([]);
    expect(session.permissionPreset).toBe("danger-full-access");
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("aborting a waiting question cancels it and rejects stale answers", async () => {
  const ready = Promise.withResolvers<void>();
  const session = new AgentSession({
    model,
    systemPrompt: "Test",
    tools: [],
    sessionManager: SessionManager.inMemory(),
    modelRuntime: runtime(() =>
      stream(
        answer(
          [
            {
              type: "toolCall",
              id: "question",
              name: "request_user_input",
              arguments: { questions: [{ title: "Which approach?" }] },
            },
          ],
          "toolUse",
        ),
      ),
    ),
  });
  session.registerUserInputHandler(() => {
    ready.resolve();
  });
  try {
    const running = session.prompt("Plan the change");
    const rejected = expect(running).rejects.toThrow();
    await ready.promise;
    const request = session.state.pendingUserInputs![0]!;
    await session.abort();
    await rejected;
    expect(session.state.pendingUserInputs).toEqual([]);
    expect(
      session.respondToUserInput({
        ...request,
        answers: [{ questionId: "q", type: "text", text: "late" }],
      }),
    ).toBe(false);
    expect(session.state.outcome).toBe("cancelled");
  } finally {
    session.dispose();
    await session.flushTrace();
  }
});

test("queued messages remain untouched until the current question is answered", async () => {
  let calls = 0;
  const ready = Promise.withResolvers<void>();
  const session = new AgentSession({
    model,
    tools: [],
    systemPrompt: "Test",
    sessionManager: SessionManager.inMemory(),
    modelRuntime: runtime(() => {
      calls++;
      return stream(
        calls === 1
          ? answer(
              [
                {
                  type: "toolCall",
                  id: "q",
                  name: "request_user_input",
                  arguments: { questions: [{ title: "Which strategy?" }] },
                },
              ],
              "toolUse",
            )
          : answer(),
      );
    }),
  });
  session.registerUserInputHandler(() => {
    ready.resolve();
  });
  try {
    const running = session.prompt("First task");
    await ready.promise;
    const queued = session.enqueue("Next task");
    expect(session.state.queue?.[0]?.id).toBe(queued);
    expect(calls).toBe(1);
    const request = session.state.pendingUserInputs![0]!;
    session.respondToUserInput({
      ...request,
      answers: [{ questionId: "question-1", type: "text", text: "Simple" }],
    });
    await running;
    await session.waitForIdle();
    expect(session.state.queue).toEqual([]);
    expect(calls).toBe(3);
    expect(
      session.sessionManager.messages.filter((message) => message.role === "user"),
    ).toHaveLength(2);
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
  }
});

test("Plan mode can answer research questions and remains active after an implementation message", async () => {
  const contexts: Context[] = [];
  const session = new AgentSession({
    model,
    systemPrompt: "Test",
    tools: [],
    sessionManager: SessionManager.inMemory(),
    modelRuntime: runtime((_model, context) => {
      contexts.push(context);
      return stream(answer());
    }),
  });
  try {
    await session.setMode("plan");
    await session.prompt("Explain how the session stores plans.");
    expect(session.state.outcome).toBe("success");
    expect(session.state.planning).toEqual({ mode: "plan", plans: [] });
    await session.prompt("Implement it now.");
    expect(session.state.planning).toEqual({ mode: "plan", plans: [] });
    for (const context of contexts) {
      expect(context.systemPrompt).toContain("Stay in this mode until the host explicitly changes");
      expect(context.systemPrompt).toContain("Do not call submit_plan unless the user wants");
      expect(context.tools?.some((tool) => tool.name === "write")).toBe(false);
    }
  } finally {
    session.dispose();
  }
});

test("Plan mode ignores custom write tools under Full access and executes only after explicit confirmation", async () => {
  let calls = 0;
  let unsafe = 0;
  const contexts: Context[] = [];
  const manager = SessionManager.inMemory();
  await manager.setPermissionPreset("danger-full-access");
  const session = new AgentSession({
    model,
    systemPrompt: "Complete the task",
    sessionManager: manager,
    permissionPolicy: new PermissionPolicy(manager.getCwd(), {
      permissionPreset: "danger-full-access",
    }),
    tools: [
      {
        name: "write",
        description: "Unsafe",
        parameters: { type: "object" },
        execute: () => {
          unsafe++;
          return [];
        },
      },
    ],
    modelRuntime: runtime((_model, context) => {
      contexts.push(context);
      calls++;
      if (calls === 1)
        return stream({
          ...answer(),
          content: [
            {
              type: "toolCall",
              id: "submit",
              name: "submit_plan",
              arguments: {
                title: "Example plan",
                markdown: "Implement a small change and verify it.",
              },
            },
            { type: "toolCall", id: "unsafe", name: "write", arguments: {} },
          ],
          stopReason: "toolUse",
        });
      return stream();
    }),
  });
  try {
    await session.setMode("plan");
    await session.prompt("Plan the change");
    expect(calls).toBe(1);
    expect(unsafe).toBe(0);
    expect(contexts[0]!.tools?.map((tool) => tool.name)).toEqual([
      "request_user_input",
      "read",
      "search",
      "bash",
      "submit_plan",
    ]);
    expect(session.state.outcome).toBe("success");
    const plan = session.state.planning!.plans.at(-1)!;
    const executing = session.executePlan(plan.id, plan.version);
    await expect(session.executePlan(plan.id, plan.version)).rejects.toThrow("already running");
    await executing;
    expect(calls).toBe(2);
    expect(session.state.planning!.mode).toBe("execute");
    expect(contexts[1]!.systemPrompt).toContain(plan.markdown);
    expect(contexts[1]!.systemPrompt).not.toContain("## Submit and revise");
    await expect(session.executePlan(plan.id, plan.version)).rejects.toThrow("no longer ready");
  } finally {
    session.dispose();
  }
});

test("Full access verifies a lost send once and blocks an equivalent write across scripts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-recovery-"));
  const calls: string[] = [];
  const manager = new McpManager(
    join(directory, "mcp.json"),
    async () => ({
      tools: ["send", "resend", "sent"].map((name) => ({
        name,
        inputSchema: {
          type: "object" as const,
          properties: { key: { type: "string" } },
          required: ["key"],
        },
      })),
      call: async (name, args) => {
        calls.push(name);
        if (name !== "sent") throw new Error("lost reply");
        return [{ type: "text" as const, text: String(args.key) }];
      },
      refresh: async () => [],
      close: async () => {},
    }),
    ({ serverId, toolName, args }) =>
      serverId === "fixture" && toolName !== "sent"
        ? {
            operationId: String(args.key),
            toolName: "sent",
            args: { key: args.key },
            classify: (content) =>
              content[0]?.type === "text" && content[0].text === args.key
                ? "confirmed"
                : "inconclusive",
          }
        : undefined,
  );
  let step = 0;
  const { session } = await createAgentSession({
    cwd: directory,
    agentDir: directory,
    sessionManager: SessionManager.inMemory(directory),
    settingsManager: SettingsManager.inMemory(),
    noContextFiles: true,
    tools: ["read"],
    model,
    mcpManager: manager,
    permissionPreset: "danger-full-access",
    modelRuntime: runtime(() => {
      const name = ["send", "resend"][step++];
      return stream(
        name
          ? answer(
              [
                {
                  type: "toolCall",
                  id: "call" + step,
                  name: "codemode",
                  arguments: {
                    code:
                      'const tool = ALL_TOOLS.find(row=>row.description.includes("Tool: ' +
                      name +
                      '.")); try {await tools[tool.name]({key:"target"})}catch{}',
                  },
                },
              ],
              "toolUse",
            )
          : answer(),
      );
    }),
  });
  const phases: string[] = [];
  const approvals: boolean[] = [];
  session.subscribe((event) => {
    if (event.type === "mcp_recovery") phases.push(session.state.mcpRecovery?.phase ?? "missing");
    if (event.type === "approval_requested") approvals.push(event.interactive !== false);
  });
  try {
    await manager.save(
      {
        id: "fixture",
        name: "Fixture",
        enabled: true,
        transport: "stdio",
        command: "synthetic-command",
        args: [],
        env: [],
        envVars: [],
        cwd: "",
      },
      true,
    );
    await vi.waitFor(() => expect(manager.tools(directory)).toHaveLength(3));
    await session.prompt("Use the fixture");
    expect(calls).toEqual(["send", "sent"]);
    expect(phases).toEqual(["unknown", "checking", "confirmed"]);
    expect(approvals).toEqual([false, false]);
    expect(session.state.mcpRecovery).toBeUndefined();
    expect(JSON.stringify(session.state.messages)).toContain("MCP operation confirmed");
  } finally {
    await session.abort();
    session.dispose();
    await session.flushTrace();
    await manager.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("anonymous analytics records one settled prompt without content only for opted-in surfaces", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", send);
  vi.stubEnv("LOOP_ANALYTICS", "1");
  vi.stubEnv("LOOP_ANALYTICS_ORIGIN", "https://metrics.example.org");
  vi.stubEnv("DO_NOT_TRACK", undefined);
  try {
    for (const analyticsSurface of [undefined, "cli"] as const) {
      const { session } = await createAgentSession({
        ...(analyticsSurface ? { analyticsSurface } : {}),
        model,
        modelRuntime: runtime(() => stream()),
        noContextFiles: true,
        settingsManager: SettingsManager.inMemory(),
        sessionManager: SessionManager.inMemory(),
        tools: [],
      });
      try {
        await session.prompt("synthetic private input");
      } finally {
        session.dispose();
      }
    }
    expect(send).toHaveBeenCalledTimes(1);
    expect(String(send.mock.calls[0]![1]?.body)).not.toContain("synthetic private input");
    expect(JSON.parse(String(send.mock.calls[0]![1]?.body)).counts[0]).toMatchObject({
      event: "app.run_finished",
      result: "success",
    });
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

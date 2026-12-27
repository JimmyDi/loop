import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";
import { AgentSession, SessionManager } from "@loop/coding-agent";
import { expect, test } from "vitest";

import { collect, summarize, simulateResume, type Scenario } from "./baseline";

test("counts actual observations and fails duplicate execution", () => {
  const { record, finish } = collect("unknown");
  record("dispatch", {});
  record("effect", {});
  record("model", { tokens: 12, costUsd: 0.002 });
  record("model", { tokens: 12, costUsd: 0.002 });
  expect(finish("unknown", 7).passed).toBe(true);
  record("effect", {});
  const row = finish("unknown", 8);
  expect(row.passed).toBe(false);
  expect(summarize([row])).toMatchObject({
    completionRate: 0,
    interventions: 0,
    durationMs: 8,
    costUsd: 0.004,
    tokens: 24,
  });
});

test("simulation only dispatches work without a previous attempt", () => {
  expect(simulateResume(["a", "b", "a"])).toEqual({ executions: 2, blocked: 1 });
  expect(simulateResume(["op", "op", "op"])).toEqual({ executions: 1, blocked: 2 });
});

test("an unexpected fixture error leaves a failed row", async () => {
  expect(
    await exercise("compaction", () => {
      throw new Error("fixture failure");
    }),
  ).toMatchObject({ id: "compaction", outcome: "failed", passed: false });
});

test("offline session contracts", async () => {
  const rows = [];
  for (const id of ["timeout", "compaction", "cancel", "deny", "unknown"] as const) {
    rows.push(await exercise(id));
  }
  const observed = summarize(rows);
  const simulated = simulateResume(["op", "op", "op"]);
  console.log(
    JSON.stringify({
      source: "offline SDK, synthetic usage and decisions, local elapsed ms",
      observed,
      simulated,
    }),
  );
  expect(rows.filter((row) => !row.passed)).toEqual([]);
  expect(observed).toMatchObject({
    completionRate: 1,
    interventions: 1,
    tokens: 96,
    costUsd: 0.016,
  });
  expect(simulated).toEqual({ executions: 1, blocked: 2 });
});

const model: Model<"openai-completions"> = {
  id: "offline",
  name: "Fixture",
  api: "openai-completions",
  provider: "fixture",
  baseUrl: "https://example.invalid",
  input: ["text"],
  reasoning: false,
  contextWindow: 32000,
  maxTokens: 512,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

const reply = (call: boolean): AssistantMessage => ({
  role: "assistant",
  api: model.api,
  provider: model.provider,
  model: model.id,
  timestamp: 1,
  content: call
    ? [{ type: "toolCall", id: "op", name: "fixture", arguments: {} }]
    : [{ type: "text", text: "Synthetic summary" }],
  stopReason: call ? "toolUse" : "stop",
  usage: {
    input: 10,
    output: 2,
    totalTokens: 12,
    cacheRead: 0,
    cacheWrite: 0,
    cost: { input: 0.001, output: 0.001, total: 0.002, cacheRead: 0, cacheWrite: 0 },
  },
});

const exercise = async (id: Scenario, respond = reply) => {
  const manager = SessionManager.inMemory();
  const { record, finish } = collect(id);
  const history = [
    { role: "user" as const, content: "x".repeat(26000), timestamp: 1 },
    { role: "user" as const, content: "Latest", timestamp: 2 },
  ];
  if (id === "compaction") await manager.commit(history);
  let first = true;
  let outcome = "unsettled";
  const session: AgentSession = new AgentSession({
    sessionManager: manager,
    model,
    systemPrompt: "Offline fixture",
    title: { mode: "off" },
    maxTurns: 3,
    modelRuntime: {
      getModel: () => model,
      getModels: () => [model],
      checkModel: async () => {},
      streamSimple: () => {
        const call = first && id !== "compaction";
        first = false;
        const message = respond(call);
        record("model", { tokens: message.usage.totalTokens, costUsd: message.usage.cost.total });
        const stream = createAssistantMessageEventStream();
        stream.push({ type: "start", partial: message });
        stream.push({ type: "done", reason: call ? "toolUse" : "stop", message });
        return stream;
      },
    },
    tools: [
      {
        name: "fixture",
        description: "Synthetic operation",
        parameters: { type: "object", properties: {} },
        execute: async (_, signal) => {
          record("dispatch", {});
          if (id === "cancel") {
            void session.abort();
            signal.throwIfAborted();
          }
          if (id === "timeout" || id === "deny") {
            const result = await session.requestApproval(
              { toolName: "fixture", toolCallId: "op", reason: "Synthetic effect" },
              { signal, timeoutMs: id === "timeout" ? 10 : null },
            );
            outcome = result.outcome;
            if (!outcome.startsWith("allowed-")) throw new Error(outcome);
          }
          record("effect", {});
          throw new Error("unknown");
        },
      },
    ],
  });
  session.registerApprovalHandler((request) => {
    if (id === "deny" && session.respondToApproval({ ...request, decision: "rejected" }))
      record("decision", {});
  });
  const start = performance.now();
  try {
    if (id === "compaction") {
      await session.compact();
      expect(manager.messages).toEqual(history);
      expect(manager.getCompactions()).toMatchObject([
        { firstKeptMessageIndex: 1, summary: "Synthetic summary" },
      ]);
      outcome = "compacted";
    } else if (id === "cancel") {
      await expect(session.prompt("Run fixture")).rejects.toThrow(/cancel/i);
      outcome = session.state.outcome;
    } else {
      await session.prompt("Run fixture");
      const results = manager.messages.filter((message) => message.role === "toolResult");
      expect(results).toMatchObject([{ toolCallId: "op", isError: true }]);
      if (id === "unknown" && JSON.stringify(results[0].content).includes("unknown"))
        outcome = "unknown";
      expect(session.state.pendingApprovals ?? []).toEqual([]);
    }
    return finish(outcome, performance.now() - start);
  } catch (error) {
    return {
      ...finish("failed", performance.now() - start),
      failure: error instanceof Error ? error.name : "Error",
    };
  } finally {
    await session.dispose();
  }
};

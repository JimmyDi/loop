import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { AssistantMessage, Context, Message, Model } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";

import { AgentSession } from "../agent-session";
import { ContextBudgetExceededError } from "../context-budget";
import type { ModelRuntime } from "../model-runtime";
import { SessionManager } from "../session-manager";
import { SkillManager } from "../skills/skill-manager";
import type { SessionEvent } from "../types/session";

const model: Model<"openai-completions"> = {
  id: "fixture",
  name: "Fixture",
  provider: "fixture",
  api: "openai-completions",
  baseUrl: "https://example.invalid",
  input: ["text"],
  reasoning: false,
  contextWindow: 32000,
  maxTokens: 1024,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

const user = (length: number, timestamp = 1): Message => ({
  role: "user",
  content: "x".repeat(length),
  timestamp,
});

const answer = (text = "Complete", content?: AssistantMessage["content"]): AssistantMessage => ({
  role: "assistant",
  content: content ?? [{ type: "text", text }],
  stopReason: content ? "toolUse" : "stop",
  api: model.api,
  provider: model.provider,
  model: model.id,
  timestamp: 1,
  usage: {
    input: 100,
    output: 10,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 110,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});

const stream = (message = answer()) => {
  const native = createAssistantMessageEventStream();
  native.push({ type: "done", reason: message.stopReason as "stop" | "toolUse", message });
  native.end();
  return native;
};

const runtime = (streamSimple: ModelRuntime["streamSimple"]): ModelRuntime => ({
  getModel: () => model,
  getModels: () => [model],
  checkModel: async () => {},
  streamSimple,
});

const isSummary = (context: Context) =>
  context.systemPrompt?.startsWith("Summarize the conversation");

test("pressure compacts before dispatch, atomically preserves originals and restores projection", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-auto-compact-"));
  const manager = await SessionManager.create(root, join(root, "sessions"));
  const original = [user(108000), answer("Previous result")];
  await manager.commit(original);
  const events: SessionEvent[] = [];
  const contexts: Context[] = [];
  let summaries = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Current rules",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) {
        summaries++;
        expect(context.tools).toEqual([]);
        return stream(answer("Goal: continue. Completed: previous work."));
      }
      contexts.push(structuredClone(context));
      return stream();
    }),
  });
  session.subscribe((event) => {
    events.push(event);
  });
  try {
    await session.prompt("Continue reviewing");
    expect(summaries).toBe(1);
    expect(contexts).toHaveLength(1);
    expect(JSON.stringify(contexts[0])).toContain("<summary>");
    expect(JSON.stringify(contexts[0])).not.toContain("x".repeat(1000));
    expect(session.state.messages.slice(0, 2)).toEqual(original);
    expect(manager.messages).toHaveLength(4);
    expect(manager.getCompactions()).toHaveLength(1);
    expect(events.filter((event) => event.type === "compaction_start")).toHaveLength(1);
    expect(events.filter((event) => event.type === "compaction_end")).toHaveLength(1);
    expect(session.state.activeCompaction).toBeUndefined();
    expect(session.state.contextBudget?.fits).toBe(true);
    expect(session.modelInputProjection?.sources[0]?.type).toBe("compaction");
    expect(JSON.stringify(events.find((event) => event.type === "compaction_end"))).not.toContain(
      "Goal: continue",
    );
    const reopened = await SessionManager.open(manager.sessionFile!);
    expect(reopened.messages).toEqual(manager.messages);
    const restored = new AgentSession({
      model,
      sessionManager: reopened,
      systemPrompt: "Current rules",
      tools: [],
      modelRuntime: runtime((_model, context) => {
        expect(isSummary(context)).toBeFalsy();
        expect(JSON.stringify(context)).toContain("Goal: continue");
        return stream();
      }),
    });
    await restored.prompt("Continue after restart");
    restored.dispose();
  } finally {
    session.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("tool continuations compact live results without repeating tools or moving source indexes", async () => {
  const manager = SessionManager.inMemory();
  await manager.commit([user(55000), answer(), user(45000, 2), answer()]);
  let main = 0;
  let summaries = 0;
  let executions = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [
      {
        name: "read",
        description: "Read fixture",
        parameters: { type: "object" },
        execute: () => {
          executions++;
          return [{ type: "text", text: "result " + "r".repeat(8000) }];
        },
      },
    ],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) {
        summaries++;
        return stream(answer("Completed earlier work; current task continues."));
      }
      main++;
      if (main === 1)
        return stream(
          answer("", [{ type: "toolCall", id: "read-once", name: "read", arguments: {} }]),
        );
      expect(context.messages.map((message) => message.role)).toEqual([
        "user",
        "user",
        "assistant",
        "toolResult",
      ]);
      expect(context.messages.at(-1)?.content).toEqual([
        { type: "text", text: "result " + "r".repeat(8000) },
      ]);
      return stream();
    }),
  });
  try {
    await session.prompt("Read the fixture");
    expect([main, summaries, executions]).toEqual([2, 1, 1]);
    expect(manager.messages).toHaveLength(8);
    expect(manager.getCompactions()[0]?.historyMessageCount).toBe(7);
    expect(
      session.modelInputProjection?.sources.slice(1).map((source) => source.messageIndex),
    ).toEqual([4, 5, 6]);
  } finally {
    session.dispose();
  }
});

test("restart during generation reuses the checkpoint for a large completed tool batch", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-compact-restart-"));
  const directory = join(root, "sessions");
  const saved = join(root, "saved");
  const manager = await SessionManager.create(root, directory);
  await manager.commit([user(1000), answer()]);
  const output = "x".repeat(111500);
  let executions = 0;
  let summaries = 0;
  const options = {
    model,
    systemPrompt: "Rules",
    tools: [
      {
        name: "inspect",
        description: "Inspect",
        parameters: { type: "object" },
        execute: () => {
          executions++;
          return [{ type: "text" as const, text: output }];
        },
      },
    ],
  };
  let calls = 0;
  const session = new AgentSession({
    ...options,
    sessionManager: manager,
    modelRuntime: runtime(async (_model, context) => {
      if (isSummary(context)) return stream(answer("Progress " + ++summaries));
      if (++calls === 1)
        return stream(
          answer("", [{ type: "toolCall", name: "inspect", id: "one", arguments: {} }]),
        );
      // Capture only what survived on disk before the response and final history save.
      await cp(directory, saved, { recursive: true });
      return stream();
    }),
  });
  try {
    await session.prompt("Inspect");
    const reopened = await SessionManager.open(join(saved, manager.getSessionId(), "meta.json"));
    const before = summaries;
    expect(before).toBe(1);
    const restored = new AgentSession({
      ...options,
      sessionManager: reopened,
      modelRuntime: runtime((_model, context) => {
        if (isSummary(context)) return stream(answer("Progress " + ++summaries));
        expect(context.messages[0]?.content).toContain("Progress " + before);
        expect(JSON.stringify(context.messages)).not.toContain(output);
        return stream();
      }),
    });
    try {
      const budget = restored.state.contextBudget!;
      expect(reopened.messages.at(-1)).toMatchObject({
        role: "toolResult",
        content: [{ type: "text", text: output }],
      });
      expect(restored.state.compaction?.toolBatchEndIndex).toBe(5);
      expect(restored.state.compaction?.id).toBe(session.state.compaction?.id);
      expect(budget.estimatedInputTokens).toBeLessThan(budget.inputLimit * 0.9);
      await restored.prompt("Continue");
      expect(summaries).toBe(before);
      expect(executions).toBe(1);
    } finally {
      restored.dispose();
    }
  } finally {
    session.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("later prompts merge the previous summary and advance original history boundaries", async () => {
  const manager = SessionManager.inMemory();
  await manager.commit([user(108000), answer()]);
  let summaries = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) {
        summaries++;
        if (summaries === 2) expect(JSON.stringify(context.messages)).toContain("First checkpoint");
        return stream(answer(summaries === 1 ? "First checkpoint" : "Merged checkpoint"));
      }
      return stream();
    }),
  });
  try {
    await session.prompt("q".repeat(108000));
    await session.prompt("Continue");
    expect(summaries).toBe(2);
    expect(manager.getCompactions().map((entry) => entry.firstKeptMessageIndex)).toEqual([2, 4]);
    expect(manager.messages).toHaveLength(6);
    expect(session.modelInputProjection?.sources[0]).toMatchObject({
      type: "compaction",
      summarizedBefore: 4,
    });
    expect(session.state.contextBudget?.fits).toBe(true);
  } finally {
    session.dispose();
  }
});

test("one emergency pass lowers retention only when the first summary remains over budget", async () => {
  const manager = SessionManager.inMemory();
  await manager.commit([user(40000), answer(), user(16000, 2), answer()]);
  let summaries = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "s".repeat(100000),
    tools: [],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) {
        summaries++;
        return stream(answer("Prior progress"));
      }
      return stream();
    }),
  });
  try {
    await session.prompt("q".repeat(4000));
    expect(summaries).toBe(2);
    expect(manager.getCompactions().map((entry) => entry.firstKeptMessageIndex)).toEqual([2, 4]);
    expect(session.state.contextBudget?.fits).toBe(true);
  } finally {
    session.dispose();
  }
});

test.each([false, true])(
  "failed summaries continue only below the hard limit (overflow=%s)",
  async (overflow) => {
    const manager = SessionManager.inMemory();
    await manager.commit([user(overflow ? 120000 : 108000), answer()]);
    let main = 0;
    const events: SessionEvent[] = [];
    const session = new AgentSession({
      model,
      sessionManager: manager,
      systemPrompt: "Rules",
      tools: [],
      modelRuntime: runtime((_model, context) => {
        if (isSummary(context)) throw new Error("Summary unavailable");
        main++;
        return stream();
      }),
    });
    session.subscribe((event) => {
      events.push(event);
    });
    try {
      if (overflow)
        await expect(session.prompt("Continue")).rejects.toBeInstanceOf(ContextBudgetExceededError);
      else await session.prompt("Continue");
      expect(main).toBe(overflow ? 0 : 1);
      expect(session.state.compactionWarning).toBe(overflow ? undefined : "summary_failed");
      expect(session.state.contextBudget?.compactionFailure).toBe(
        overflow ? "summary_failed" : undefined,
      );
      expect(manager.getCompactions()).toEqual([]);
      expect(manager.messages[2]?.content).toBe("Continue");
      expect(session.state.activeCompaction).toBeUndefined();
      if (!overflow)
        expect(events.find((event) => event.type === "compaction_end")).toMatchObject({
          error: "Summary unavailable",
        });
    } finally {
      session.dispose();
    }
  },
);

test("cancelling automatic compaction saves the accepted prompt without a checkpoint", async () => {
  const manager = SessionManager.inMemory();
  await manager.commit([user(108000), answer()]);
  const ready = Promise.withResolvers<void>();
  let main = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) {
        ready.resolve();
        return createAssistantMessageEventStream();
      }
      main++;
      return stream();
    }),
  });
  const pending = session.prompt("Continue");
  const rejected = expect(pending).rejects.toThrow("cancelled");
  await ready.promise;
  expect(session.state.activeCompaction?.startedAt).toEqual(expect.any(Number));
  await session.abort();
  await rejected;
  expect(main).toBe(0);
  expect(manager.messages).toHaveLength(3);
  expect(manager.getCompactions()).toEqual([]);
  expect(session.state.outcome).toBe("cancelled");
  expect(session.state.compactionWarning).toBeUndefined();
  session.dispose();
});

test("save failure keeps the live history and checkpoint pending; flush never regenerates", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-auto-save-"));
  const directory = join(root, "sessions");
  const manager = await SessionManager.create(root, directory);
  await manager.commit([user(108000), answer()]);
  let summaries = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) {
        summaries++;
        return stream(answer("Saved progress"));
      }
      throw new Error("Must not dispatch after failed save");
    }),
  });
  const previous = await readFile(manager.sessionFile!, "utf8");
  await rename(directory, join(root, "saved"));
  await writeFile(directory, "Blocked storage fixture");
  try {
    await expect(session.prompt("Continue")).rejects.toThrow();
    expect(manager.hasPendingSave).toBe(true);
    expect(manager.messages).toHaveLength(3);
    expect(manager.getCompactions()).toHaveLength(1);
    await rm(directory);
    await rename(join(root, "saved"), directory);
    expect(await readFile(manager.sessionFile!, "utf8")).toBe(previous);
    await session.flush();
    expect(summaries).toBe(1);
    const restored = await SessionManager.open(manager.sessionFile!);
    expect(restored.messages).toEqual(manager.messages);
    expect(restored.getCompactions()).toEqual(manager.getCompactions());
  } finally {
    session.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("cancellation during checkpoint persistence waits before releasing the session lock", async () => {
  const manager = SessionManager.inMemory();
  await manager.commit([user(108000), answer()]);
  const saving = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const commit = manager.commit.bind(manager);
  let delayed = false;
  manager.commit = async (...args) => {
    if (args[3]?.compactions && !delayed) {
      delayed = true;
      saving.resolve();
      await release.promise;
    }
    await commit(...args);
  };
  let main = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) return stream(answer("Saved progress"));
      main++;
      return stream();
    }),
  });
  const pending = session.prompt("Continue");
  const rejected = expect(pending).rejects.toThrow("cancelled");
  try {
    await saving.promise;
    let settled = false;
    const aborting = session.abort().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(session.isRunning).toBe(true);
    await expect(session.prompt("Overlapping request")).rejects.toThrow("already running");
    release.resolve();
    await aborting;
    await rejected;
    expect(main).toBe(0);
    expect(manager.messages).toHaveLength(3);
    expect(manager.getCompactions()).toHaveLength(1);
    expect(manager.hasPendingSave).toBe(false);
    expect(session.state.outcome).toBe("cancelled");
  } finally {
    release.resolve();
    await session.abort();
    session.dispose();
  }
});

test("newly selected Skill expansions influence pressure and remain mapped after compaction", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-auto-skill-"));
  const skills = new SkillManager(join(root, "personal"), join(root, "shared"));
  let session: AgentSession | undefined;
  try {
    const directory = join(root, ".agents/skills/example");
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, "SKILL.md"),
      "---\nname: example\ndescription: Review source\n---\n" + "s".repeat(12000),
    );
    await skills.refresh(root);
    const skill = skills.view(root).skills[0]!;
    const manager = await SessionManager.create(root, join(root, "sessions"));
    await manager.commit([user(96000), answer()]);
    let summaries = 0;
    session = new AgentSession({
      model,
      sessionManager: manager,
      skillManager: skills,
      systemPrompt: "Rules",
      tools: [],
      modelRuntime: runtime((_model, context) => {
        if (isSummary(context)) {
          summaries++;
          expect(JSON.stringify(context.messages)).not.toContain("s".repeat(1000));
          return stream(answer("Prior work completed"));
        }
        expect(JSON.stringify(context.messages)).toContain("s".repeat(1000));
        expect(JSON.stringify(context.messages)).toContain("Review this");
        return stream();
      }),
    });
    await session.prompt("Review this", { skills: [skill.id] });
    expect(summaries).toBe(1);
    expect(manager.messages[2]?.content).toBe("Review this");
    expect(session.modelInputProjection?.skillExpansions?.[0]?.messageIndex).toBe(2);
    expect(manager.getRuntimeContexts()[0]?.skills?.[0]?.id).toBe(skill.id);
    const restored = await SessionManager.open(manager.sessionFile!);
    expect(restored.getRuntimeContexts()).toEqual(manager.getRuntimeContexts());
  } finally {
    session?.dispose();
    await skills.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("unhelpful summaries do not create checkpoints or cause immediate repeated attempts", async () => {
  const manager = SessionManager.inMemory();
  await manager.commit([user(108000), answer()]);
  let summaries = 0;
  let main = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [
      {
        name: "read",
        description: "Read",
        parameters: { type: "object" },
        execute: () => [{ type: "text", text: "Small result" }],
      },
    ],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) {
        summaries++;
        return stream(answer("s".repeat(109000)));
      }
      main++;
      return stream(
        main <= 3
          ? answer("", [
              {
                type: "toolCall",
                id: "read-" + main,
                name: "read",
                arguments: {},
              },
            ])
          : answer(),
      );
    }),
  });
  try {
    await session.prompt("Continue");
    expect(summaries).toBe(2);
    expect(main).toBe(4);
    expect(session.state.compactionWarning).toBe("no_reduction");
    expect(manager.getCompactions()).toEqual([]);
  } finally {
    session.dispose();
  }
});

test.each([false, true])(
  "oversized tool batches continue in the same prompt and survive restart (prior=%s)",
  async (prior) => {
    const root = await mkdtemp(join(tmpdir(), "loop-compact-batches-"));
    const manager = await SessionManager.create(root, join(root, "sessions"));
    if (prior) await manager.commit([user(5000), answer()]);
    const events: string[] = [];
    const summaries: string[] = [];
    const main: Context[] = [];
    let executions = 0;
    const output = "start-data" + "r".repeat(120000) + "end-data";
    const session = new AgentSession({
      model,
      sessionManager: manager,
      systemPrompt: "Rules",
      tools: [
        {
          name: "inspect",
          description: "Inspect",
          parameters: { type: "object" },
          execute: () => [{ type: "text", text: ++executions === 1 ? output : "second result" }],
        },
      ],
      modelRuntime: runtime((_model, context) => {
        if (isSummary(context)) {
          summaries.push(String(context.messages[0]?.content));
          return stream(answer("Progress " + summaries.length));
        }
        main.push(structuredClone(context));
        if (main.length > 1) return stream(answer("Finished"));
        return stream(
          answer("", [
            { type: "toolCall", id: "one", name: "inspect", arguments: {} },
            { type: "toolCall", id: "two", name: "inspect", arguments: {} },
          ]),
        );
      }),
    });
    session.subscribe((event) => {
      if (event.type.startsWith("compaction_") || event.type === "agent_settled")
        events.push(event.type);
    });
    try {
      await session.prompt("Inspect both");
      expect(events).toEqual(["compaction_start", "compaction_end", "agent_settled"]);
      expect(main).toHaveLength(2);
      expect(executions).toBe(2);
      expect(summaries).toHaveLength(2);
      expect(summaries[0]).toContain("start-data");
      expect(summaries[1]).toContain("Progress 1");
      expect(summaries[1]).toContain("end-data");
      expect(summaries[1]).toContain("second result");
      expect(main[1]?.messages.map((message) => message.role)).toEqual(["user", "user"]);
      expect(main[1]?.messages[0]?.content).toContain("Progress 2");
      expect(main[1]?.messages[1]?.content).toBe("Inspect both");
      expect(session.state.contextBudget?.fits).toBe(true);
      expect(session.state.outcome).toBe("success");
      const anchor = prior ? 2 : 0;
      expect(manager.getCompactions()).toMatchObject([
        {
          firstKeptMessageIndex: anchor,
          toolBatchEndIndex: anchor + 4,
          usage: { totalTokens: 220 },
        },
      ]);
      expect(session.modelInputProjection?.sources[0]).toMatchObject({
        toolBatchEndIndex: anchor + 4,
      });
      const reopened = await SessionManager.open(manager.sessionFile!);
      expect(reopened.messages[anchor + 2]?.content).toEqual([{ type: "text", text: output }]);
      const restored = new AgentSession({
        model,
        sessionManager: reopened,
        systemPrompt: "Rules",
        tools: [],
        modelRuntime: runtime((_model, context) => {
          expect(JSON.stringify(context.messages)).not.toContain("start-data");
          expect(context.messages.map((message) => message.role)).toEqual([
            "user",
            "user",
            "assistant",
            "user",
          ]);
          return stream();
        }),
      });
      try {
        await restored.prompt("Next");
      } finally {
        restored.dispose();
      }
    } finally {
      session.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("a failed fragment never publishes a partial checkpoint or repeats tools", async () => {
  const manager = SessionManager.inMemory();
  let summaries = 0;
  let executions = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [
      {
        name: "inspect",
        description: "Inspect",
        parameters: { type: "object" },
        execute: () => {
          executions++;
          return [{ type: "text", text: "x".repeat(120000) }];
        },
      },
    ],
    modelRuntime: runtime((_model, context) => {
      if (!isSummary(context))
        return stream(
          answer("", [{ type: "toolCall", name: "inspect", id: "one", arguments: {} }]),
        );
      if (++summaries === 2) throw new Error("Summary unavailable");
      return stream(answer("Partial"));
    }),
  });
  try {
    await expect(session.prompt("Inspect")).rejects.toBeInstanceOf(ContextBudgetExceededError);
    expect([summaries, executions]).toEqual([2, 1]);
    expect(session.state.contextBudget).toMatchObject({ compactionFailure: "summary_failed" });
    expect(manager.getCompactions()).toEqual([]);
    expect(manager.messages.at(-1)?.role).toBe("toolResult");
    expect(session.state.contextBudget?.fits).toBe(false);
  } finally {
    session.dispose();
  }
});

test("queued work compacts inside the same running loop before its model request", async () => {
  const manager = SessionManager.inMemory();
  await manager.commit([user(10000), answer()]);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let main = 0;
  let summaries = 0;
  let settled = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [],
    modelRuntime: runtime(async (_model, context) => {
      if (isSummary(context)) {
        summaries++;
        return stream(answer("Prior work summarized"));
      }
      main++;
      if (main === 1) {
        entered.resolve();
        await release.promise;
        return stream(answer("x".repeat(100000)));
      }
      expect(context.messages[0]).toMatchObject({ role: "user" });
      expect(JSON.stringify(context.messages)).toContain("Prior work summarized");
      return stream(answer());
    }),
  });
  session.subscribe((event) => {
    if (event.type === "agent_settled") settled++;
  });
  try {
    const running = session.prompt("first");
    await entered.promise;
    session.enqueue("next", { id: "next" });
    release.resolve();
    await running;
    expect(main).toBe(2);
    expect(summaries).toBeGreaterThan(0);
    expect(settled).toBe(1);
    expect(session.state.queue).toEqual([]);
    expect(manager.getCompactions().length).toBeGreaterThan(0);
    expect(manager.getPromptTimings()).toHaveLength(2);
  } finally {
    release.resolve();
    await session.abort();
    session.dispose();
  }
});

test("repeated pressure retains recent batches and merges only new progress", async () => {
  const manager = SessionManager.inMemory();
  const main: Context[] = [];
  const summaries: string[] = [];
  const outputs = ["a".repeat(98000), "b".repeat(10000), "c".repeat(100000), "d".repeat(120000)];
  let executions = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [
      {
        name: "inspect",
        description: "Inspect",
        parameters: { type: "object" },
        execute: () => [{ type: "text", text: outputs[executions++]! }],
      },
    ],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) {
        summaries.push(String(context.messages[0]?.content));
        return stream(answer("Progress " + summaries.length));
      }
      main.push(structuredClone(context));
      if (main.length > outputs.length) return stream(answer("Finished"));
      return stream(
        answer("", [
          { type: "toolCall", name: "inspect", id: "step-" + main.length, arguments: {} },
        ]),
      );
    }),
  });
  try {
    await session.prompt("Review");
    expect(executions).toBe(4);
    expect(manager.getCompactions().map((checkpoint) => checkpoint.toolBatchEndIndex)).toEqual([
      3, 7, 9,
    ]);
    expect(main[2]?.messages.map((message) => message.role)).toEqual([
      "user",
      "user",
      "assistant",
      "toolResult",
    ]);
    expect(main[2]?.messages.at(-1)?.content).toEqual([{ type: "text", text: outputs[1] }]);
    expect(summaries[1]).toContain("Progress 1");
    expect(summaries[1]).not.toContain(outputs[0]);
    expect(summaries[1]).toContain(outputs[1]);
    expect(summaries[2]).toContain("Progress 2");
    expect(summaries[2]).not.toContain(outputs[2]);
    expect(session.state.compaction?.toolBatchEndIndex).toBe(9);
    expect(session.state.outcome).toBe("success");
  } finally {
    session.dispose();
  }
});

test("a nonreducing prefix can give way to a completed batch on hard overflow", async () => {
  const manager = SessionManager.inMemory();
  // The batch alone stays below the automatic threshold, but both turns exceed the hard limit.
  await manager.commit([user(18000), answer()]);
  let summaries = 0;
  let calls = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [
      {
        name: "inspect",
        description: "Inspect",
        parameters: { type: "object" },
        execute: () => [{ type: "text", text: "x".repeat(98000) }],
      },
    ],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context))
        return stream(answer(++summaries === 1 ? "s".repeat(19000) : "Completed"));
      return ++calls === 1
        ? stream(answer("", [{ type: "toolCall", name: "inspect", id: "one", arguments: {} }]))
        : stream();
    }),
  });
  try {
    await session.prompt("Inspect");
    expect(calls).toBe(2);
    expect(summaries).toBe(2);
    expect(manager.getCompactions()).toMatchObject([{ toolBatchEndIndex: 5 }]);
  } finally {
    session.dispose();
  }
});

test.each(["progress", "stall", "deadline", "overflow", "provider"] as const)(
  "automatic compaction bounds individual fragments and the full operation (%s)",
  async (scenario) => {
    const manager = SessionManager.inMemory();
    await manager.commit([user(800000), answer()]);
    const deadlines: AbortController[] = [];
    const requests: AbortController[] = [];
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const timer = new AbortController();
      if (ms === 600_000) deadlines.push(timer);
      if (ms === 120_000) requests.push(timer);
      return timer.signal;
    });
    let fragments = 0;
    let main = 0;
    const events: SessionEvent[] = [];
    const session = new AgentSession({
      model: { ...model, contextWindow: 220000 },
      sessionManager: manager,
      systemPrompt: "Rules",
      tools: [
        {
          name: "inspect",
          description: "Inspect",
          parameters: { type: "object" },
          execute: () => [
            { type: "text", text: scenario === "overflow" ? "y".repeat(90000) : "ok" },
          ],
        },
      ],
      modelRuntime: runtime((_model, context) => {
        if (!isSummary(context)) {
          if (++main > 1) return stream();
          return stream(
            answer("", [{ type: "toolCall", name: "inspect", id: "one", arguments: {} }]),
          );
        }
        if (++fragments === 2) {
          if (scenario === "provider") {
            throw Object.assign(new Error("Request expired"), { code: "ETIMEDOUT" });
          }
          const timer =
            scenario === "deadline"
              ? deadlines[0]
              : scenario === "progress"
                ? requests[0]
                : requests.at(-1);
          timer!.abort(
            new DOMException("The operation was aborted due to timeout", "TimeoutError"),
          );
        }
        return stream(answer("Part " + fragments));
      }),
    });
    session.subscribe((event) => {
      events.push(event);
    });
    try {
      await session.prompt("Continue");
      expect(main).toBe(2);
      expect(session.state.outcome).toBe("success");
      expect(deadlines).toHaveLength(scenario === "overflow" ? 2 : 1);
      expect(requests).toHaveLength(fragments);
      if (scenario === "progress" || scenario === "overflow") {
        expect(fragments).toBe(scenario === "progress" ? 2 : 4);
        expect(manager.getCompactions()).toMatchObject([{ summary: "Part " + fragments }]);
        expect(session.state.compactionWarning).toBeUndefined();
      } else {
        expect(fragments).toBe(2);
        expect(manager.getCompactions()).toEqual([]);
        expect(events.find((event) => event.type === "compaction_end")).toMatchObject({
          warning: "timeout",
        });
        expect(session.state.compactionWarning).toBe("timeout");
        await session.prompt("Next");
        expect(session.state.compactionWarning).toBeUndefined();
        expect(manager.getCompactions()).toHaveLength(1);
      }
    } finally {
      timeout.mockRestore();
      session.dispose();
    }
  },
);

test("oversized earlier text is summarized in order before dispatching the latest prompt", async () => {
  const manager = SessionManager.inMemory();
  const earlier = user(120000);
  await manager.commit([earlier, answer()]);
  const fragments: string[] = [];
  let main = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      if (isSummary(context)) {
        fragments.push(String(context.messages[0]?.content));
        return stream(answer("Progress " + fragments.length));
      }
      main++;
      expect(context.messages.at(-1)?.content).toBe("Continue");
      return stream();
    }),
  });
  try {
    await session.prompt("Continue");
    expect(fragments).toHaveLength(2);
    expect(fragments[1]).toContain("Progress 1");
    expect(fragments[1]).toContain("Complete");
    expect(main).toBe(1);
    expect(manager.messages[0]).toEqual(earlier);
    expect(manager.getCompactions()).toMatchObject([{ summary: "Progress 2" }]);
  } finally {
    session.dispose();
  }
});

test("a large summary rejected with OTHER shrinks and resumes without replaying the prompt", async () => {
  const manager = SessionManager.inMemory();
  const large = { ...model, contextWindow: 1048576, maxTokens: 69839 };
  await manager.commit([user(3900000), answer("End of history")]);
  const sizes: number[] = [];
  let main = 0;
  const session = new AgentSession({
    model: large,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      if (!isSummary(context)) {
        main++;
        return stream();
      }
      const input = String(context.messages[0]?.content);
      sizes.push(input.length);
      if (input.length > 500000) throw new Error("Provider stopped with: OTHER");
      return stream(answer(input.includes("End of history") ? "Finished" : "Progress"));
    }),
  });
  try {
    await session.prompt("Continue");
    expect(sizes[0]).toBeLessThan(800000);
    expect(sizes[1]).toBeLessThan(sizes[0]!);
    expect(sizes.length).toBeLessThan(15);
    expect(main).toBe(1);
    expect(manager.getCompactions()).toMatchObject([{ summary: "Finished" }]);
    expect(session.state.contextBudget?.fits).toBe(true);
  } finally {
    session.dispose();
  }
});

test("manual compaction recovers persistent OTHER after an automatic failure without losing history", async () => {
  const manager = SessionManager.inMemory();
  await manager.commit([
    { role: "user", content: "Review files " + "x".repeat(120000), timestamp: 1 },
    answer("Review finished"),
  ]);
  let summaries = 0;
  let main = 0;
  const session = new AgentSession({
    model,
    sessionManager: manager,
    systemPrompt: "Rules",
    tools: [],
    modelRuntime: runtime((_model, context) => {
      if (!isSummary(context)) {
        main++;
        return stream();
      }
      summaries++;
      const native = createAssistantMessageEventStream();
      native.push({
        type: "error",
        reason: "error",
        error: { ...answer(), stopReason: "error", errorMessage: "Provider stopped with: OTHER" },
      });
      native.end();
      return native;
    }),
  });
  try {
    await expect(session.prompt("Continue")).rejects.toBeInstanceOf(ContextBudgetExceededError);
    expect(manager.getCompactions()).toEqual([]);
    const original = manager.messages;
    await session.compact();
    expect(summaries).toBe(4);
    expect(session.state.compaction?.local).toBe(true);
    expect(session.state.contextBudget?.fits).toBe(true);
    expect(manager.messages).toEqual(original);
    const saved = manager.getCompactions()[0]!;
    expect(saved.summary).toContain("Review files");
    expect(saved.summary).toContain("Review finished");
    expect(saved.summary).not.toContain("x".repeat(10000));
    await session.prompt("Resume");
    expect(main).toBe(1);
  } finally {
    session.dispose();
  }
});

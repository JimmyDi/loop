import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";
import { createAgentSession } from "../sdk";
import { createModelRuntime, knowledgeModel } from "../model-runtime";
import { SessionManager } from "../session-manager";
import { SettingsManager } from "../settings-manager";
import { KnowledgeManager } from "./manager";
import { knowledgeTools } from "./tools";
import { KnowledgeLibrary } from "./library";
vi.mock("../model-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../model-runtime")>()),
  knowledgeModel: vi.fn(),
}));

test("a running session discovers a selected source on the next prompt and reads the cited result", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".test-"));
  vi.mocked(knowledgeModel).mockReturnValue({
    id: "test",
    embed: async (texts) => texts.map(() => new Float32Array([1, 0])),
    query: async () => new Float32Array([1, 0]),
    rank: async () => [1],
  });
  const model = createModelRuntime().getModel("anthropic", "claude-opus-4-5")!;
  let step = 0;
  let documentId = "";
  let reference = "";
  const { session } = await createAgentSession({
    agentDir: join(root, "data"),
    model,
    sessionManager: SessionManager.inMemory(root),
    settingsManager: SettingsManager.inMemory(),
    noContextFiles: true,
    modelRuntime: {
      getModel: () => model,
      getModels: () => [model],
      checkModel: async () => {},
      streamSimple: (_, context) => {
        const stream = createAssistantMessageEventStream();
        const available = context.tools?.map((t) => t.name) ?? [];
        for (const name of [
          "knowledge_list",
          "knowledge_outline",
          "knowledge_search",
          "knowledge_read",
        ])
          expect(available.includes(name)).toBe(step >= 1 && step <= 3);
        const last = context.messages.at(-1);
        let id = "";
        if (step === 2 || step === 3) {
          if (last?.role !== "toolResult" || last.content[0]?.type !== "text")
            throw new Error("Expected result");
          const result = JSON.parse(last.content[0].text);
          const passage = step === 2 ? result[0] : result;
          reference = "[source](#cite/knowledge/" + documentId + "/line/1/2)";
          expect(passage.citation).toEqual({
            documentId,
            unit: "line",
            start: 1,
            end: 2,
            markdown: reference,
          });
          if (step === 2) {
            expect(result[0].path).toBe("guide.md");
            expect(result[0].id).toBeTypeOf("string");
            id = result[0].id;
          } else expect(result).toMatchObject({ line: 1, body: "Example\npolicy" });
        }
        const call = step === 1 || step === 2;
        const stopReason = call ? "toolUse" : "stop";
        const args: Record<string, string | number> = step === 1 ? { query: "policy" } : { id };
        const content = call
          ? [
              {
                type: "toolCall" as const,
                id: "tool" + step,
                name: step === 1 ? "knowledge_search" : "knowledge_read",
                arguments: args,
              },
            ]
          : [{ type: "text" as const, text: "See " + reference }];
        step++;
        stream.push({
          type: "done",
          reason: stopReason,
          message: {
            role: "assistant",
            content,
            stopReason,
            api: model.api,
            model: model.id,
            provider: model.provider,
            timestamp: step,
            usage: {
              input: 1,
              output: 1,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 2,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
          },
        });
        stream.end();
        return stream;
      },
    },
  });
  try {
    await session.prompt("Start");
    const library = new KnowledgeLibrary(join(root, "data"));
    documentId = library.add("guide.md", "Example\npolicy");
    await library.addSources(session.sessionId, [documentId]);
    await session.prompt("Find policy");
    library.removeSources(session.sessionId);
    await session.prompt("Done");
    expect(step).toBe(5);
  } finally {
    session.dispose();
    await session.flushTrace();
    vi.resetAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});

test("task tools scope documents, read ranges and recheck access for every call", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  const rank = vi.fn(async () => [1]);
  vi.mocked(knowledgeModel).mockReturnValue({
    id: "fixture",
    embed: async (texts) => texts.map(() => new Float32Array([1])),
    query: async () => new Float32Array([1]),
    rank,
  });
  try {
    const library = new KnowledgeLibrary(dir);
    const documentId = library.add("guide.md", "# Intro\nOne\n## Details\nTwo");
    const other = library.add("guide.md", "Other text");
    const hidden = library.add("private.txt", "Hidden");
    await library.addSources("task", [documentId, other]);
    await library.addSources("other", [hidden]);
    const tools = knowledgeTools(new KnowledgeManager("task", dir));
    const call = async (name: string, args: Record<string, unknown>) => {
      const [block] = await tools
        .find((t) => t.name === name)!
        .execute(args, new AbortController().signal);
      if (block?.type !== "text") throw new Error("Expected text");
      return JSON.parse(block.text);
    };
    const { documents } = await call("knowledge_list", {});
    expect(documents).toHaveLength(2);
    expect(documents).toContainEqual(
      expect.objectContaining({ documentId, ready: true, lines: 4 }),
    );
    expect((await call("knowledge_outline", { documentId })).entries).toMatchObject([
      { level: 1, line: 1, title: "Intro" },
      { level: 2, line: 3, title: "Details", citation: { start: 3, end: 3 } },
    ]);
    expect(await call("knowledge_read", { documentId, startLine: 2, endLine: 3 })).toMatchObject({
      body: "One\n## Details",
      citation: { documentId, start: 2, end: 3 },
    });
    expect(rank).not.toHaveBeenCalled();
    expect(await call("knowledge_search", { query: "text", documentId: other })).toMatchObject([
      { documentId: other },
    ]);
    expect(rank.mock.calls[0]).toEqual(["text", ["Other text"], expect.any(AbortSignal)]);
    await expect(call("knowledge_read", { id: "x", documentId, startLine: 1 })).rejects.toThrow();
    await expect(call("knowledge_read", { documentId, startPage: 1 })).rejects.toThrow();
    library.removeSources("task", [documentId]);
    for (const id of [hidden, documentId]) {
      await expect(call("knowledge_outline", { documentId: id })).rejects.toThrow("unavailable");
      await expect(call("knowledge_read", { documentId: id, startLine: 1 })).rejects.toThrow(
        "unavailable",
      );
      expect(await call("knowledge_search", { documentId: id, query: "text" })).toEqual([]);
    }
  } finally {
    vi.resetAllMocks();
    await rm(dir, { recursive: true, force: true });
  }
});

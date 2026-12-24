import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";
import { createAgentSession } from "../sdk";
import { createModelRuntime, knowledgeModel } from "../model-runtime";
import { SessionManager } from "../session-manager";
import { SettingsManager } from "../settings-manager";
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
        expect(available.includes("knowledge_search")).toBe(step >= 1 && step <= 3);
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

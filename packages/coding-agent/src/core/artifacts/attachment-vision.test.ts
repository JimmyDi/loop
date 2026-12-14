import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import { expect, test } from "vitest";

import { createAgentSession } from "../sdk";
import { SessionManager } from "../session-manager";
import { SettingsManager } from "../settings-manager";

const vision: Model<"openai-completions"> = {
  id: "vision",
  name: "Vision",
  api: "openai-completions",
  provider: "fixture",
  baseUrl: "https://example.invalid",
  input: ["text", "image"],
  reasoning: false,
  contextWindow: 32000,
  maxTokens: 1024,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const textOnly = { ...vision, id: "text", input: ["text"] } satisfies typeof vision;

const respond = (
  content: AssistantMessage["content"],
  stopReason: AssistantMessage["stopReason"],
) => {
  const message: AssistantMessage = {
    role: "assistant",
    api: vision.api,
    provider: vision.provider,
    model: vision.id,
    content,
    stopReason,
    timestamp: Date.now(),
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  const stream = createAssistantMessageEventStream();
  stream.push({ type: "done", reason: stopReason === "toolUse" ? "toolUse" : "stop", message });
  stream.end(message);
  return stream;
};

test("dispatches artifact and read results as images, preserving references in history", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-attachment-vision-"));
  try {
    const cwd = join(root, "workspace");
    await mkdir(cwd);
    const source = await SessionManager.create(cwd, join(root, "source"));
    const target = await SessionManager.create(cwd, join(root, "target"));
    const data =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNM0AAAAASUVORK5CYII=";
    await writeFile(join(cwd, "image.png"), Buffer.from(data, "base64"));
    const [image] = await source.registerArtifacts(["image.png"]);
    const saved = await target.copyArtifactAttachment(source, image!.id);
    const reference = {
      type: "text" as const,
      text:
        "Attached generated file (local file reference):\n" +
        JSON.stringify({ ...saved, sessionId: source.getSessionId(), artifactId: image!.id }),
    };
    await source.deleteArtifact(image!.id);
    const calls: Context[] = [];
    const { session } = await createAgentSession({
      model: vision,
      cwd,
      agentDir: join(root, "agent"),
      sessionManager: target,
      settingsManager: SettingsManager.inMemory(),
      noContextFiles: true,
      telemetry: false,
      tools: ["read"],
      title: { mode: "off" },
      modelRuntime: {
        getModel: (_provider, id) => (id === textOnly.id ? textOnly : vision),
        getModels: () => [vision, textOnly],
        checkModel: async () => {},
        streamSimple: (_model, context) => {
          calls.push(context);
          if (calls.length % 2 === 1)
            return respond(
              [
                {
                  type: "toolCall",
                  name: "read",
                  id: "read-" + calls.length,
                  arguments: { path: "image.png" },
                },
              ],
              "toolUse",
            );
          return respond([{ type: "text", text: "Finished" }], "stop");
        },
      },
    });
    try {
      await session.prompt([reference]);
      const visual = { type: "image", mimeType: "image/png", data };
      expect(calls[0]?.messages.find(({ role }) => role === "user")?.content).toEqual([
        reference,
        visual,
      ]);
      expect(calls[1]?.messages.find(({ role }) => role === "toolResult")?.content).toEqual([
        visual,
      ]);
      expect(target.messages.find(({ role }) => role === "user")?.content).toEqual([reference]);

      await session.setModel(textOnly);
      await session.prompt([reference]);
      const latest = calls[2]?.messages.filter(({ role }) => role === "user").at(-1);
      expect(latest?.content).toEqual([
        { type: "text", text: expect.stringContaining("does not support visual input") },
      ]);
      expect(calls[3]?.messages.filter(({ role }) => role === "toolResult").at(-1)).toMatchObject({
        isError: true,
        content: [
          { type: "text", text: "The current model does not support visual input for images" },
        ],
      });
    } finally {
      session.dispose();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

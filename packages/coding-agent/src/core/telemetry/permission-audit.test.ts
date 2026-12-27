import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";
import { TraceRecorder } from "@loop/telemetry";
import type { TraceEvent, TraceMode } from "@loop/telemetry";
import { expect, test, vi } from "vitest";

import { SessionTrace } from "./session-trace";
import { getTraceDir } from "../../config";
import { createAgentSession } from "../sdk";
import { SessionManager } from "../session-manager";
import { SettingsManager } from "../settings-manager";

const marker = "synthetic-private-value";
const input = {
  toolCallId: marker,
  toolName: marker,
  reason: marker,
  operation: {
    kind: "browser-use" as const,
    origin: marker,
    action: "open" as const,
    arguments: { nested: [marker] },
  },
};

const model: Model<"openai-completions"> = {
  api: "openai-completions",
  id: "synthetic",
  name: "Synthetic",
  provider: "synthetic",
  baseUrl: "https://provider.example.test",
  contextWindow: 100000,
  maxTokens: 1000,
  input: ["text"],
  reasoning: false,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

const stream = (first: boolean) => {
  const result = createAssistantMessageEventStream();
  const message: AssistantMessage = {
    role: "assistant",
    content: first
      ? [
          {
            type: "toolCall",
            id: "fixture",
            name: "write",
            arguments: { path: marker, content: marker },
          },
        ]
      : [{ type: "text", text: "synthetic answer" }],
    api: model.api,
    provider: model.provider,
    model: model.id,
    stopReason: first ? "toolUse" : "stop",
    timestamp: 0,
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  result.push({ type: "start", partial: message });
  result.push({ type: "done", reason: first ? "toolUse" : "stop", message });
  return result;
};

const open = async (directory: string, mode: TraceMode, file?: string) => {
  let first = true;
  const { session } = await createAgentSession({
    cwd: directory,
    agentDir: directory,
    model,
    telemetry: { mode },
    sessionManager: file ? await SessionManager.open(file) : undefined,
    settingsManager: SettingsManager.inMemory(),
    noContextFiles: true,
    title: { mode: "first-prompt" },
    modelRuntime: {
      getModel: () => model,
      getModels: () => [model],
      checkModel: async () => {},
      streamSimple: () => {
        const result = stream(first);
        first = false;
        return result;
      },
    },
  });
  return session;
};

const read = async (directory: string, id: string) => {
  const path = join(getTraceDir(directory, directory), id);
  const rows: TraceEvent[] = [];
  for (const file of (await readdir(path)).filter((name) => name.endsWith(".jsonl")).sort()) {
    for (const line of (await readFile(join(path, file), "utf8")).trim().split("\n"))
      rows.push(JSON.parse(line));
  }
  return rows.filter((row) => /^(approval|permission)\./.test(row.type));
};

test.each(["content", "metadata"] as const)(
  "appends only safe audit fields across reopen (%s)",
  async (mode) => {
    const directory = await mkdtemp(join(import.meta.dirname, ".loop-audit-"));
    try {
      const session = await open(directory, mode);
      const file = session.sessionManager.getSessionFile()!;
      try {
        session.registerApprovalHandler((request) => {
          session.respondToApproval({ ...request, decision: "rejected" });
        });
        const result = await session.requestApproval(input);
        expect(result.outcome).toBe("rejected");
        expect(result.request.operation).toEqual(input.operation);
        await session.setPermissionPreset("workspace-write");
        await expect(session.setPermissionPreset(marker as never)).rejects.toThrow(
          "Invalid permission preset",
        );
      } finally {
        session.dispose();
        await session.flushTrace();
      }
      const before = await read(directory, session.sessionId);
      const resumed = await open(directory, mode, file);
      try {
        expect(
          (
            await resumed.requestApproval({
              ...input,
              operation: { ...input.operation, kind: marker as never },
            })
          ).outcome,
        ).toBe("unavailable");
        expect(resumed.permissionPreset).toBe("workspace-write");
        resumed.registerApprovalHandler((request) => {
          resumed.respondToApproval({ ...request, decision: "allowed-once" });
        });
        expect((await resumed.requestApproval(input)).outcome).toBe("allowed-once");
      } finally {
        resumed.dispose();
        await resumed.flushTrace();
      }
      const after = await read(directory, session.sessionId);
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after.at(-1)!.seq).toBeGreaterThan(before.at(-1)!.seq);
      expect(JSON.stringify(after)).not.toContain(marker);
      expect(
        after.filter((row) => row.type === "approval.completed").map((row) => row.data),
      ).toMatchObject([
        { outcome: "rejected" },
        { outcome: "unavailable" },
        { outcome: "allowed-once" },
      ]);
      expect(before[0].data).toEqual({ policy: "ask", kind: "browser-use", interactive: true });
      expect(before[0].operationId).toBeTruthy();
      expect(before[1].operationId).toBe(before[0].operationId);
      expect(
        before.filter((row) => row.type === "permission.change.completed").map((row) => row.data),
      ).toEqual([{ preset: "workspace-write", outcome: "success" }, { outcome: "error" }]);
      expect(before.find((row) => row.type === "permission.change.started")?.data).toEqual({
        previous: "read-only",
        preset: "workspace-write",
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test("protected writes are blocked without exposing the target or arguments", async () => {
  const directory = await mkdtemp(join(import.meta.dirname, ".loop-denial-"));
  try {
    const session = await open(directory, "content");
    try {
      await session.prompt("synthetic input");
    } finally {
      session.dispose();
      await session.flushTrace();
    }
    await expect(readFile(join(directory, marker))).rejects.toMatchObject({ code: "ENOENT" });
    const rows = await read(directory, session.sessionId);
    expect(rows.filter((row) => row.type === "permission.denied")).toMatchObject([
      { data: { preset: "read-only" }, parentOperationId: expect.any(String) },
    ]);
    expect(rows.find((row) => row.type === "permission.write.checked")?.data).toEqual({
      preset: "read-only",
      restricted: true,
    });
    expect(JSON.stringify(rows)).not.toContain(marker);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("unavailable trace storage preserves decisions and policy changes", async () => {
  const directory = await mkdtemp(join(import.meta.dirname, ".loop-audit-failure-"));
  try {
    await writeFile(join(directory, "traces"), "obstruction");
    const session = await open(directory, "metadata");
    try {
      expect(session.traceStatus?.complete).toBe(false);
      expect((await session.requestApproval(input)).outcome).toBe("unavailable");
      await session.setPermissionPreset("danger-full-access");
      expect(await session.requestApproval(input)).toMatchObject({
        outcome: "allowed-once",
        source: "full-access",
      });
    } finally {
      session.dispose();
      await session.flushTrace();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a throwing recorder cannot interrupt approval or leave a preset change busy", async () => {
  const directory = await mkdtemp(join(import.meta.dirname, ".loop-recorder-"));
  try {
    const session = await open(directory, "content");
    const spy = vi.spyOn(TraceRecorder.prototype, "record").mockImplementation(() => {
      throw new Error(marker);
    });
    try {
      await expect(session.requestApproval(input)).resolves.toMatchObject({
        outcome: "unavailable",
      });
      await session.setPermissionPreset("workspace-write");
      await session.setPermissionPreset("read-only");
      expect(session.permissionPreset).toBe("read-only");
    } finally {
      spy.mockRestore();
      session.dispose();
      await session.flushTrace();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("unrecognized observations cannot bypass the audit field list", async () => {
  const directory = await mkdtemp(join(import.meta.dirname, ".loop-observation-"));
  try {
    const recorder = await TraceRecorder.open(directory, "synthetic-session");
    try {
      const spy = vi.spyOn(recorder, "record");
      const trace = new SessionTrace(recorder);
      trace.observation({ type: "permission.unknown", text: marker } as never);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      await recorder.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

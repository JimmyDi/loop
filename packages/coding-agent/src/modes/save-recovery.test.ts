import { getRequestListener } from "@hono/node-server";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { expect, test } from "vitest";

import { SessionManager } from "../core/session-manager";

const checkRecovery = async (failure: "transient" | "conflict") => {
  const dir = await mkdtemp(join(tmpdir(), "loop-recovery-"));
  const store = join(dir, "sessions");
  const original = { role: "user" as const, content: "Original", timestamp: 0 };
  const winning = [original, { role: "user" as const, content: "Winning history", timestamp: 1 }];
  const args = ["--session-dir", store];
  if (failure === "conflict") {
    const existing = await SessionManager.create(dir, store);
    await existing.commit([original]);
    await existing.setTitle({ text: "Fixture", source: "user", messageIndices: [] });
    args.push("--session", existing.sessionFile!);
  }
  let messagesPath = "";
  let requests = 0;
  const server = await serveTest({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      await request.json();
      requests++;
      const [sessionId] = await readdir(store);
      messagesPath = join(store, sessionId!, "messages.jsonl");
      if (failure === "conflict") {
        const winner = await SessionManager.open(join(store, sessionId!, "meta.json"));
        await winner.commit(winning);
        await winner.setPinned(true);
      } else {
        // Block history writes without racing the independent title metadata write.
        await rename(messagesPath, messagesPath + "-old");
        await mkdir(messagesPath);
      }

      const chunk = (delta: object, finish_reason: string | null) =>
        "data: " +
        JSON.stringify({
          id: "test",
          object: "chat.completion.chunk",
          created: 1,
          model: "test",
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        "\n\n";

      return new Response(
        chunk({ content: "saved answer" }, null) + chunk({}, "stop") + "data: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  });
  const child = spawnProcess(
    [
      process.execPath,
      "--conditions=loop-source",
      "--import",
      import.meta.resolve("tsx"),
      join(import.meta.dirname, "../cli.ts"),
      "-p",
      "--no-context-files",
      "--tools",
      "",
      ...args,
      "hello",
    ],
    {
      cwd: dir,
      env: {
        PATH: process.env.PATH!,
        HOME: dir,
        LOOP_DATA_DIR: dir,
        LOOP_AI_PROVIDER: "local-test",
        LOOP_MODEL: "test",
        LOOP_AI_API_KEY: "test-key",
        LOOP_AI_BASE_URL: server.url.href + "v1",
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  try {
    if (failure === "conflict") {
      child.stdin.end();
      const timeout = AbortSignal.timeout(7000);
      const exited = await Promise.race([
        child.exited,
        once(timeout, "abort").then(() => "hung after EOF"),
      ]);
      expect(exited).toBe(1);
      expect(requests).toBe(1);
      const errors = await new Response(child.stderr).text();
      expect(errors).toContain("Session version conflict");
      expect(errors).not.toContain("enter /flush");
      const sessions = await SessionManager.list(dir, store);
      expect(sessions).toHaveLength(2);
      const winner = sessions.find((item) => item.pinnedAt)!;
      expect((await SessionManager.open(winner.path)).messages).toEqual(winning);
      const copy = sessions.find((item) => !item.pinnedAt)!;
      expect(errors).toContain(copy.path);
      expect((await SessionManager.open(copy.path)).messages).toMatchObject([
        original,
        { role: "user" },
        { role: "assistant", content: [{ type: "text", text: "saved answer" }] },
      ]);
      return;
    }
    const reader = child.stderr.getReader();
    let errors = "";

    while (!errors.includes("enter /flush")) {
      const next = await reader.read();

      if (next.done) throw new Error(errors || "CLI exited before recovery");

      errors += new TextDecoder().decode(next.value);
    }

    expect(child.exitCode).toBeNull();
    await rm(messagesPath, { recursive: true });
    await rename(messagesPath + "-old", messagesPath);
    child.stdin.write("/flush\n");
    await child.stdin.flush();

    expect(await child.exited).toBe(1);
    expect(requests).toBe(1);
    expect((await SessionManager.continueRecent(dir, store)).messages).toHaveLength(2);
    expect(await new Response(child.stdout).text()).toBe("");
    await reader.cancel();
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");

    await child.exited;
    await server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
};

test("print retains a failed save and flushes it without another model call", () =>
  checkRecovery("transient"));

test(
  "print preserves a conflicting result separately and exits on EOF",
  () => checkRecovery("conflict"),
  15000,
);

const serveTest = async (options: {
  hostname: string;
  port: number;
  fetch(request: Request): Response | Promise<Response>;
}) => {
  const server = createServer(getRequestListener(options.fetch));
  server.listen(options.port, options.hostname);
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  return {
    url: new URL("http://127.0.0.1:" + address.port + "/"),
    stop: async (_force?: boolean) =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
};

const spawnProcess = (
  argv: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    stdin?: string;
    stdout?: string;
    stderr?: string;
  } = {},
) => {
  const child = spawn(argv[0]!, argv.slice(1), {
    cwd: options.cwd,
    env: options.env,
    stdio: [options.stdin === "pipe" ? "pipe" : "ignore", "pipe", "pipe"],
  });
  const exited = once(child, "close").then(
    ([code, signal]) => code ?? (signal === "SIGINT" ? 130 : 143),
  );
  return {
    exited,
    get exitCode() {
      return child.exitCode;
    },
    kill: (signal?: NodeJS.Signals) => child.kill(signal),
    stdout: Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>,
    stderr: Readable.toWeb(child.stderr!) as ReadableStream<Uint8Array>,
    stdin: {
      end: () => child.stdin!.end(),
      write: (text: string) => child.stdin!.write(text),
      flush: async () => {},
    },
  };
};

import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test, vi } from "vitest";

import * as writes from "../../utils/atomic-write";
import { SessionManager } from "../session-manager";

test("split storage pages UTF-8 rounds, appends without rewriting and rebuilds its index", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".history-test-"));
  try {
    const manager = await SessionManager.create(root, root);
    const directory = dirname(manager.sessionFile!);
    expect((await readdir(directory)).sort()).toEqual([
      "index.json",
      "messages.jsonl",
      "meta.json",
    ]);
    const messages = Array.from({ length: 8 }, (_, timestamp) => ({
      role: "user" as const,
      content: "测试 🌍 " + timestamp,
      timestamp,
    }));
    await manager.commit(messages);
    const original = await readFile(join(directory, "messages.jsonl"), "utf8");
    const latest = await manager.readHistory();
    expect(latest).toMatchObject({ start: 5, end: 8, total: 8, messages: messages.slice(5) });
    expect((await manager.readHistory(0)).messages).toEqual([]);
    const earlier = await manager.readHistory(latest.start, latest.revision);
    expect(earlier).toMatchObject({ start: 2, end: 5, messages: messages.slice(2, 5) });
    expect((await manager.readHistory(earlier.start)).messages).toEqual(messages.slice(0, 2));
    await manager.setTitle({
      text: "A longer synthetic title",
      source: "user",
      messageIndices: [],
    });
    expect(await readFile(join(directory, "messages.jsonl"), "utf8")).toBe(original);
    await appendFile(join(directory, "messages.jsonl"), '{"incomplete":');
    expect((await SessionManager.open(manager.sessionFile!)).messages).toEqual(messages);
    const next = { role: "user" as const, content: "Next", timestamp: 9 };
    await manager.commit([...messages, next]);
    expect(await readFile(join(directory, "messages.jsonl"), "utf8")).toBe(
      original + JSON.stringify(next) + "\n",
    );
    await expect(manager.readHistory(5, latest.revision)).rejects.toThrow("history changed");
    await rm(join(directory, "index.json"));
    expect((await manager.readHistory()).messages).toEqual([...messages.slice(6), next]);
    expect(JSON.parse(await readFile(join(directory, "index.json"), "utf8")).entries).toHaveLength(
      9,
    );
    await writeFile(join(directory, "index.json"), "invalid");
    expect((await manager.readHistory(3)).messages).toEqual(messages.slice(0, 3));
    await manager.commit(messages.slice(0, 2));
    expect((await SessionManager.open(manager.sessionFile!)).messages).toEqual(
      messages.slice(0, 2),
    );
    expect((await manager.readHistory()).messages).toEqual(messages.slice(0, 2));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("legacy sessions migrate only on explicit open and retain their original backup", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".migration-test-"));
  try {
    const memory = SessionManager.inMemory(root);
    const legacy = join(root, memory.getSessionId() + ".jsonl");
    const messages = [{ role: "user" as const, content: "Synthetic request", timestamp: 1 }];
    const source =
      [memory.getHeader(), ...messages].map((row) => JSON.stringify(row)).join("\n") + "\n";
    await writeFile(legacy, source);
    expect(await readdir(root)).toEqual([memory.getSessionId() + ".jsonl"]);
    expect(await SessionManager.list(root, root)).toHaveLength(1);
    expect(await readdir(root)).toHaveLength(1);
    const manager = await SessionManager.open(legacy);
    expect(manager.sessionFile).toBe(join(root, memory.getSessionId(), "meta.json"));
    expect(manager.messages).toEqual(messages);
    expect(await readFile(legacy, "utf8")).toBe(source);
    expect(await SessionManager.list(root, root)).toHaveLength(1);
    expect((await SessionManager.open(legacy)).messages).toEqual(messages);
    await rm(manager.sessionFile!);
    await expect(SessionManager.open(legacy)).rejects.toThrow();
    await writeFile(manager.sessionFile!, "invalid");
    await expect(SessionManager.open(legacy)).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const initial = { role: "user" as const, content: "Initial", timestamp: 1 };

const writer = (path: string, content: string) => {
  const child = spawn(
    process.execPath,
    [
      "--conditions=loop-source",
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      `
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    import { once } from "node:events";
    import { SessionManager } from "@loop/coding-agent";
    const [, path, content] = process.argv;
    const manager = await SessionManager.open(path);
    if (content === "paused") {
      const rename = fs.rename;
      fs.rename = async (source, target) => {
        if (target === path) {
          process.send("publishing");
          await once(process, "message");
        }
        return rename(source, target);
      };
      syncBuiltinESMExports();
    }
    process.send("ready");
    await once(process, "message");
    try {
      await manager.commit([...manager.messages, { role: "user", content, timestamp: 2 }]);
      process.send("saved");
    } catch (error) {
      process.send(error.message);
    }
    process.disconnect();
    `,
      path,
      content,
    ],
    { stdio: ["ignore", "ignore", "inherit", "ipc"] },
  );
  const receive = async () =>
    (await once(child, "message", { signal: AbortSignal.timeout(10000) }))[0];
  const ready = receive();
  const start = async () => {
    const response = receive();
    child.send("start");
    return response;
  };
  return { child, ready, start, content };
};

test("two processes committing the same snapshot publish exactly one append", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".race-test-"));
  const writers: ReturnType<typeof writer>[] = [];
  try {
    const manager = await SessionManager.create(root, root);
    await manager.commit([initial]);
    const path = manager.sessionFile!;
    writers.push(writer(path, "first"), writer(path, "second"));
    expect(await Promise.all(writers.map((item) => item.ready))).toEqual(["ready", "ready"]);
    const results = await Promise.all(writers.map((item) => item.start()));
    expect([...results].sort()).toEqual(["Session version conflict", "saved"]);
    const content = writers[results.indexOf("saved")]!.content;
    const expected = [initial, { role: "user", content, timestamp: 2 }];
    expect((await SessionManager.open(path)).messages).toEqual(expected);
    expect(await readFile(join(dirname(path), "messages.jsonl"), "utf8")).toBe(
      expected.map((row) => JSON.stringify(row) + "\n").join(""),
    );
  } finally {
    for (const item of writers) item.child.kill();
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

test("a metadata-only change rejects stale history before truncating even an uncommitted tail", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".metadata-test-"));
  try {
    const manager = await SessionManager.create(root, root);
    const path = manager.sessionFile!;
    const stale = await SessionManager.open(path);
    await manager.setPinned(true);
    const messages = join(dirname(path), "messages.jsonl");
    await appendFile(messages, "partial");
    const snapshot = () =>
      Promise.all(
        [path, messages, join(dirname(path), "index.json")].map((file) => readFile(file)),
      );
    const before = await snapshot();
    await expect(stale.commit([initial])).rejects.toThrow("Session version conflict");
    await expect(stale.flush()).rejects.toThrow("Session version conflict");
    expect(await snapshot()).toEqual(before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a live writer blocks publication until timeout and a killed writer permits recovery", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".lock-test-"));
  let holder: ReturnType<typeof writer> | undefined;
  try {
    const manager = await SessionManager.create(root, root);
    await manager.commit([initial]);
    const path = manager.sessionFile!;
    holder = writer(path, "paused");
    expect(await holder.ready).toBe("ready");
    expect(await holder.start()).toBe("publishing");
    await expect(manager.setPinned(true)).rejects.toThrow("Session write lock timeout");
    const exited = once(holder.child, "exit");
    holder.child.kill("SIGKILL");
    await exited;
    const next = { ...initial, content: "Recovered" };
    await manager.commit([initial, next]);
    expect((await SessionManager.open(path)).messages).toEqual([initial, next]);
  } finally {
    holder?.child.kill();
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

test.each([false, true])(
  "flush after interrupted directory reconstruction, concurrent winner %s",
  async (concurrent) => {
    const root = await mkdtemp(join(import.meta.dirname, ".rebuild-test-"));
    try {
      const original = await SessionManager.create(root, root);
      await original.commit([initial]);
      const path = original.sessionFile!;
      const loaded = await SessionManager.open(path);
      const next = [initial, { ...initial, content: "Pending" }];
      await rm(dirname(path), { recursive: true });
      const publish = vi
        .spyOn(writes, "atomicWrite")
        .mockRejectedValueOnce(new Error("Publication failed"));
      try {
        await expect(loaded.commit(next)).rejects.toThrow("Publication failed");
        expect(publish).toHaveBeenCalledWith(path, expect.any(String));
      } finally {
        publish.mockRestore();
      }
      expect(await readdir(dirname(path))).toEqual(["messages.jsonl"]);
      if (concurrent) {
        await rm(dirname(path), { recursive: true });
        const winner = [initial, { ...initial, content: "Winner" }];
        await original.commit(winner);
        await expect(loaded.flush()).rejects.toThrow("Session version conflict");
        expect((await SessionManager.open(path)).messages).toEqual(winner);
        expect(loaded.messages).toEqual(next);
      } else {
        await loaded.flush();
        expect((await SessionManager.open(path)).messages).toEqual(next);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("a failed conflict copy retains pending history until a separate session is published", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".copy-test-"));
  try {
    const manager = await SessionManager.create(root, root);
    const path = manager.sessionFile!;
    const stale = await SessionManager.open(path);
    const winner = [{ ...initial, content: "Winning history" }];
    await manager.commit(winner);
    await manager.setPinned(true);
    await expect(stale.commit([initial])).rejects.toThrow("Session version conflict");
    expect(stale.hasSaveConflict).toBe(true);
    const publish = vi.spyOn(writes, "atomicWrite").mockRejectedValueOnce(new Error("Copy failed"));
    try {
      await expect(stale.saveConflictCopy()).rejects.toThrow("Copy failed");
      expect(publish).toHaveBeenCalledWith(
        expect.stringContaining("meta.json"),
        expect.any(String),
      );
    } finally {
      publish.mockRestore();
    }
    expect(stale.hasPendingSave).toBe(true);
    expect(stale.messages).toEqual([initial]);
    const afterFailure = await readdir(root, { recursive: true });
    const collision = vi
      .spyOn(crypto, "randomUUID")
      .mockReturnValueOnce(manager.getSessionId() as ReturnType<typeof crypto.randomUUID>);
    try {
      await expect(stale.saveConflictCopy()).rejects.toThrow();
    } finally {
      collision.mockRestore();
    }
    expect(stale.hasSaveConflict).toBe(true);
    expect(stale.messages).toEqual([initial]);
    const copy = await stale.saveConflictCopy();
    const recovered = await SessionManager.open(copy);
    expect(recovered.messages).toEqual([initial]);
    expect((await SessionManager.open(path)).messages).toEqual(winner);
    const files = (id: string) => [
      id,
      ...["meta.json", "index.json", "messages.jsonl"].map((name) => join(id, name)),
    ];
    expect((await readdir(root, { recursive: true })).sort()).toEqual(
      [...files(manager.getSessionId()), ...files(recovered.getSessionId())].sort(),
    );
    expect(afterFailure.sort()).toEqual(files(manager.getSessionId()).sort());
    expect(stale.hasPendingSave).toBe(false);
    expect(stale.hasSaveConflict).toBe(false);
    expect((await SessionManager.open(path)).getHeader().pinnedAt).toBeDefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

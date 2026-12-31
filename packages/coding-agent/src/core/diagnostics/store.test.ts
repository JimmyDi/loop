import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
  existsSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { test, expect, vi, afterEach } from "vitest";
import { DiagnosticStore } from "./store";

const root = mkdtempSync(join(import.meta.dirname, ".diagnostic-"));

const directory = join(root, "diagnostics");
const files = () => (existsSync(directory) ? readdirSync(directory).sort() : []);
const records = () =>
  files()
    .filter((file) => file.endsWith(".jsonl"))
    .flatMap((file) =>
      readFileSync(join(directory, file), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    );

// Make persistence unavailable without relying on platform-specific file permissions.
const block = () => {
  mkdirSync(directory, { recursive: true });
  renameSync(directory, directory + "-offline");
  writeFileSync(directory, "busy");
  return () => {
    rmSync(directory);
    renameSync(directory + "-offline", directory);
  };
};

afterEach(() => {
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

test.each(["validation", "upload", "parse", "ocr", "embedding", "index"] as const)(
  "isolates %s and drops arbitrary data",
  async (stage) => {
    const store = new DiagnosticStore(root);
    await store.ready();
    const trace = store.start({
      traceId: "private-marker",
      type: "private-marker.pdf",
      client: "private-marker",
      bytes: -1,
    });
    trace.enter(stage);
    trace.fail(
      new Error("private-marker", {
        cause: Object.assign(new Error("private-marker"), { code: "ENOSPC" }),
      }),
    );
    const [row] = store.list();
    expect(row).toMatchObject({
      module: "knowledge",
      result: "failed",
      stage,
      causes: ["ENOSPC"],
      environment: {
        system: process.platform,
        node: process.versions.node,
        version: expect.stringMatching(/^[0-9]+[.]/),
        release: expect.stringMatching(/^[0-9]+[.]/),
      },
      type: "unknown",
    });
    await store.close();
    expect(records()).toEqual([row]);
    expect(JSON.stringify(records())).not.toContain("private-marker");
  },
);

test("recovers interrupted work and expires at exactly 168 hours from creation", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  store.start({}).enter("parse");
  vi.advanceTimersByTime(1000);
  await store.ready();
  await store.close();
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  expect(next.list()[0]).toMatchObject({ code: "interrupted", stage: "parse" });
  vi.advanceTimersByTime(168 * 3600000 - 1001);
  expect(next.list()).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(next.list()).toEqual([]);
  await next.close();
});

test("clear prevents resurrection and failed persistence does not mask import errors", async () => {
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({});
  await store.clear();
  trace.fail(new Error());
  expect(store.list()).toEqual([]);
  await store.close();
  const restore = block();
  const broken = new DiagnosticStore(root);
  await broken.ready();
  try {
    expect(() => broken.start({}).fail(new Error())).not.toThrow();
  } finally {
    await broken.close();
    restore();
  }
});

test("removes expired rows on offline restart and on the hourly timer", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  store.start({}).fail(new Error("ENOSPC"));
  await store.close();
  expect(records()).toHaveLength(1);
  vi.advanceTimersByTime(169 * 3600000);
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  expect(files()).toEqual([]);

  next.start({}).fail(new Error("ENOSPC"));
  vi.advanceTimersByTime(168 * 3600000);
  await next.ready();
  expect(files()).toEqual([]);
  await next.close();
});

test("ignores hostile fields in persisted snapshots before returning any data", async () => {
  const store = new DiagnosticStore(root);
  await store.ready();
  store.start({ type: "pdf" }).fail(new Error("ENOSPC"));
  const original = store.list()[0]!;
  await store.close();

  const marker = "private-marker";
  const poisoned = {
    ...original,
    path: marker,
    stages: { ...original.stages, extra: marker },
    environment: { ...original.environment, arch: marker, version: marker },
    code: marker,
    causes: [marker],
    client: marker,
    type: marker,
    models: marker,
    backend: marker,
  };
  const file = join(directory, files()[0]!);
  writeFileSync(file, "invalid\n" + JSON.stringify(poisoned) + '\n{"traceId":');
  const next = new DiagnosticStore(root);
  await next.ready();
  expect(next.list()).toHaveLength(1);
  expect(JSON.stringify(next.list())).not.toContain("private-marker");
  next.start({}).fail(new Error("ENOSPC"));
  await next.close();
  expect(records()).toHaveLength(2);
  expect(readFileSync(file, "utf8")).not.toContain(marker);
});

test("clear fences an initial write blocked by an unavailable directory", async () => {
  const store = new DiagnosticStore(root);
  await store.ready();
  store.start({}).finish();
  const restore = block();

  const trace = store.start({});
  const id = crypto.randomUUID();
  trace.associate(id);
  restore();

  await store.clear();
  trace.fail(new Error("ENOSPC"));
  expect(store.current(id)).toBeUndefined();
  expect(store.list()).toEqual([]);
  expect(trace.summary()).toBeUndefined();
  await store.close();
});

test("failed terminal writes remain visible and retry before startup recovery", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({});
  trace.enter("embedding");
  const restore = block();

  try {
    trace.fail(new Error("ENOSPC"));
    vi.advanceTimersByTime(1000);
    await store.ready();
    expect(store.list()[0]).toMatchObject({ result: "failed", code: "ENOSPC" });
  } finally {
    restore();
    await store.close();
  }
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  expect(next.list()[0]?.code).toBe("ENOSPC");
  await next.close();
});

test.each([
  "knowledge_integrity_failed",
  "knowledge_runtime_missing",
  "knowledge_inference_failed",
  "knowledge_invalid_ocr_output",
  "knowledge_invalid_page",
])("keeps safe nested cause %s", async (code) => {
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({});
  trace.enter("ocr");
  trace.fail(
    new Error("knowledge_ocr_failed", {
      cause: new Error(code, { cause: new Error("private-marker") }),
    }),
  );
  expect(trace.summary()?.causes).toEqual(["knowledge_ocr_failed", code]);
  await store.close();
});

test("current attempt survives late completion and reload without exposing links", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const id = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const old = store.start({});
  old.associate(id, generation);
  const current = store.start({});
  current.associate(id, generation);
  current.fail(new Error("ENOSPC"));
  old.fail(new Error("ENOSPC"));
  await store.close();
  expect(JSON.stringify(records())).not.toContain(id);
  expect(JSON.stringify(records())).not.toContain(generation);
  const next = new DiagnosticStore(root);
  await next.ready();
  expect(next.current(id, { generation })).toEqual(current.summary());
  expect(next.current(id, { traceId: old.summary()?.traceId })).toBeUndefined();
  expect(next.current(id, { generation: crypto.randomUUID() })).toBeUndefined();
  expect(JSON.stringify(next.list())).not.toContain(id);
  expect(JSON.stringify(next.list())).not.toContain(generation);
  vi.advanceTimersByTime(168 * 3600000 - 1);
  expect(next.current(id)).toBeDefined();
  vi.advanceTimersByTime(1);
  expect(next.current(id)).toBeUndefined();
  expect(current.summary()).toBeUndefined();
  await next.maintain();
  await next.close();
  expect(files()).toEqual([]);
});

test("temporary links and summaries expire and cannot return after clear", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore();
  const id = crypto.randomUUID();
  const first = store.start({});
  first.associate(id);
  first.finish();
  vi.advanceTimersByTime(168 * 3600000 - 1);
  expect(store.current(id)).toEqual(first.summary());
  vi.advanceTimersByTime(1);
  expect(store.current(id)).toBeUndefined();
  expect(first.summary()).toBeUndefined();
  const next = store.start({});
  next.associate(id);
  await store.clear();
  next.associate(id);
  next.fail(new Error("ENOMEM"));
  expect(store.current(id)).toBeUndefined();
  expect(next.summary()).toBeUndefined();
  expect(store.list()).toEqual([]);
});

test.each(["failed", "success"])(
  "recovers %s when the directory recovers just before close",
  async (result) => {
    vi.useFakeTimers();
    const store = new DiagnosticStore(root);
    await store.ready();
    const trace = store.start({});
    trace.enter("embedding");
    const restore = block();

    try {
      if (result === "failed") trace.fail(new Error("knowledge_integrity_failed"));
      else trace.finish();
      vi.advanceTimersByTime(1000);
      await store.ready();
    } finally {
      restore();
      await store.close();
    }
    const next = new DiagnosticStore(root);
    await next.ready();
    await next.maintain();
    try {
      expect(next.list()).toEqual(result === "failed" ? [trace.summary()] : []);
      await next.clear();
    } finally {
      await next.close();
    }
    const reopened = new DiagnosticStore(root);
    await reopened.ready();
    await reopened.maintain();
    expect(reopened.list()).toEqual([]);
    await reopened.close();
  },
);

test("reused client trace IDs cannot overwrite an earlier attempt", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const traceId = crypto.randomUUID();
  const first = store.start({ traceId });
  const second = store.start({ traceId });
  second.finish();
  first.fail(new Error("ENOMEM"));
  expect(second.summary()?.traceId).not.toBe(traceId);
  expect(store.list()).toHaveLength(2);
  expect(store.list(traceId)[0]?.code).toBe("ENOMEM");
  await store.close();
});

test.each(["same", "different", "late completion"])(
  "buffered ownership survives restart with %s generation",
  async (scenario) => {
    vi.useFakeTimers();
    const store = new DiagnosticStore(root);
    await store.ready();
    const document = crypto.randomUUID();
    const generation = crypto.randomUUID();
    const nextGeneration = scenario === "different" ? crypto.randomUUID() : generation;
    const first = store.start({});
    first.associate(document, generation);
    first.enter("embedding");
    const failFirst = () => first.fail(new Error("knowledge_integrity_failed"));
    if (scenario !== "late completion") failFirst();
    const restore = block();

    const second = store.start({});
    try {
      second.associate(document, nextGeneration);
      second.enter("embedding");
      second.fail(new Error("knowledge_runtime_missing"));
      if (scenario === "late completion") failFirst();
      expect(store.current(document)).toEqual(second.summary());
    } finally {
      restore();
      await store.close();
    }
    const next = new DiagnosticStore(root);
    await next.ready();
    await next.maintain();
    try {
      const records = next.list();
      expect(records).toHaveLength(2);
      expect(records).toEqual(expect.arrayContaining([first.summary(), second.summary()]));
      expect(next.current(document)?.code).toBe("knowledge_runtime_missing");
      expect(next.current(document, { traceId: second.summary()!.traceId })).toEqual(
        second.summary(),
      );
      expect(next.current(document, { generation: nextGeneration })).toEqual(second.summary());
      expect(next.current(document, { traceId: first.summary()!.traceId })).toBeUndefined();
      if (scenario === "different") expect(next.current(document, { generation })).toBeUndefined();
      for (const value of [document, generation, nextGeneration])
        expect(JSON.stringify(records)).not.toContain(value);
    } finally {
      await next.close();
    }
  },
);

test.each(["clear", "expiry"])("buffered ownership cannot return after %s", async (action) => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  store.start({}).finish();
  const document = crypto.randomUUID();
  const restore = block();

  try {
    const trace = store.start({});
    trace.associate(document, crypto.randomUUID());
    trace.fail(new Error("ENOSPC"));
    expect(store.current(document)).toEqual(trace.summary());
  } finally {
    restore();
    await store.close();
  }
  if (action === "clear") {
    const reset = new DiagnosticStore(root);
    await reset.clear();
    await reset.close();
  } else vi.advanceTimersByTime(168 * 3600000);
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  try {
    expect(next.current(document)).toBeUndefined();
    expect(next.list()).toEqual([]);
    expect(files()).toEqual([]);
  } finally {
    await next.close();
  }
});

test("buffered ownership expiry cannot reveal a superseded attempt with a later client timestamp", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const document = crypto.randomUUID();
  const first = store.start({});
  first.associate(document);
  first.fail(new Error("ENOSPC"));
  const restore = block();

  try {
    const second = store.start({ created: Date.now() - 1000 });
    second.associate(document);
    second.fail(new Error("ENOSPC"));
    expect(store.current(document)).toEqual(second.summary());
  } finally {
    restore();
    await store.close();
  }
  vi.advanceTimersByTime(168 * 3600000 - 1000);
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  try {
    expect(next.list()).toEqual([first.summary()]);
    expect(next.current(document)).toBeUndefined();
  } finally {
    await next.close();
  }
});

test("temporary directory failures cannot replay an older owner over a newer attempt", async () => {
  vi.useFakeTimers();
  const document = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const store = new DiagnosticStore(root);
  await store.ready();
  store.start({}).finish();
  await store.clear();
  const restore = block();

  const first = store.start({});
  try {
    first.associate(document, generation);
    first.enter("embedding");
    first.fail(new Error("ETIMEDOUT"));
  } finally {
    restore();
    await store.close();
  }
  const restoreDirectory = block();

  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  const second = next.start({ created: Date.now() - 1000 });
  try {
    second.associate(document, generation);
    second.enter("embedding");
    second.fail(new Error("knowledge_inference_failed"));
    expect(next.current(document)).toEqual(second.summary());
  } finally {
    restoreDirectory();
    await next.close();
  }
  const reopened = new DiagnosticStore(root);
  await reopened.ready();
  await reopened.maintain();
  try {
    expect(reopened.list()).toHaveLength(2);
    expect(reopened.list()).toEqual(expect.arrayContaining([first.summary(), second.summary()]));
    expect(reopened.current(document)?.code).toBe("knowledge_inference_failed");
    expect(reopened.current(document, { generation, traceId: second.summary()!.traceId })).toEqual(
      second.summary(),
    );
    expect(reopened.current(document, { traceId: first.summary()!.traceId })).toBeUndefined();
  } finally {
    await reopened.close();
  }
});

test.each(["complete", "torn"])(
  "unavailable startup retries interrupted work without marking live attempts with a %s tail",
  async (schema) => {
    vi.useFakeTimers();
    const previous = new DiagnosticStore(root);
    await previous.ready();
    const abandoned = previous.start({});
    abandoned.enter("embedding");
    if (schema === "torn") previous.start({}).fail(new Error("ENOSPC"));
    await previous.close();
    if (schema === "torn") writeFileSync(join(directory, files()[0]!), "{", { flag: "a" });
    const restore = block();

    const current = new DiagnosticStore(root);
    await current.ready();
    try {
      await current.maintain();
    } finally {
      restore();
    }
    try {
      const active = current.start({ created: Date.now() - 60000 });
      active.enter("parse");
      vi.advanceTimersByTime(3600000);
      await current.ready();
      expect(current.list(abandoned.summary()!.traceId)[0]).toMatchObject({
        result: "failed",
        code: "interrupted",
        stage: "embedding",
        stages: { embedding: { status: "failed" } },
      });
      expect(current.list(active.summary()!.traceId)[0]).toMatchObject({
        result: "running",
        stage: "parse",
      });
      active.finish();
      expect(current.list(active.summary()!.traceId)[0]?.result).toBe("success");
    } finally {
      await current.close();
    }
  },
);

test.each(["before", "after"])(
  "expired ID reuse %s cleanup keeps only the new failure on restart",
  async (timing) => {
    vi.useFakeTimers();
    const store = new DiagnosticStore(root);
    await store.ready();
    const traceId = crypto.randomUUID();
    const document = crypto.randomUUID();
    const old = store.start({ traceId });
    old.associate(document);
    old.fail(new Error("ETIMEDOUT"));
    vi.advanceTimersByTime(168 * 3600000);
    expect(old.summary()).toBeUndefined();
    if (timing === "after") await store.maintain();
    try {
      const trace = store.start({ traceId });
      trace.enter("embedding");
      trace.fail(new Error("knowledge_inference_failed"));
      const fresh = trace.summary()!;
      expect(store.list(fresh.traceId)).toEqual([fresh]);
      expect(store.current(document)).toBeUndefined();
      await store.close();
      const next = new DiagnosticStore(root);
      await next.ready();
      await next.maintain();
      try {
        expect(next.list()).toEqual([fresh]);
        expect(next.current(document)).toBeUndefined();
      } finally {
        await next.close();
      }
    } finally {
      await store.close();
    }
  },
);

test("cleanup removes expired snapshots from part of a day and preserves unrelated files", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const stale = store.start({ created: Date.now() - 3600000 });
  stale.fail(new Error("ENOSPC"));
  const latest = store.start({});
  latest.fail(new Error("ENOSPC"));
  await store.close();
  expect(records()).toHaveLength(2);
  writeFileSync(join(directory, "notes.txt"), "keep");
  writeFileSync(join(directory, "events.sqlite"), "legacy");
  vi.advanceTimersByTime(167 * 3600000);
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  expect(records()).toEqual([latest.summary()]);
  await next.clear();
  expect(files()).toEqual(["events.sqlite", "notes.txt"]);
  await next.close();
});

const ownerProcess = `

import { DiagnosticStore } from "./store.ts";
const [root, phase, id, generation, nextGeneration, older, newer, time] = process.argv.slice(2);
const store = new DiagnosticStore(root);
await store.ready();

const fail = (traceId, generation, created, code) => {
  const trace = store.start({ traceId, created });
  trace.associate(id, generation);
  trace.enter("embedding");
  trace.fail(new Error(code));
};
if (phase === "first") {
  await store.maintain();
  store.start({}).finish();
  await store.clear();

  try {
    fail(older, generation, Number(time), "ETIMEDOUT");
  } finally {
    await store.close();
  }
} else if (phase === "second") {
  await store.maintain();

  try {
    fail(newer, nextGeneration, Number(time) - 10000, "knowledge_inference_failed");
  } finally {
    await store.close();
  }
} else {
  await store.maintain();
  try {
    console.log(
      JSON.stringify({
        history: store.list(),
        current: store.current(id),
        strict: store.current(id, { traceId: newer, generation: nextGeneration }),
        old: store.current(id, { traceId: older }),
      }),
    );
  } finally {
    await store.close();
  }
}
`;

test.each(["same", "different"])(
  "three processes preserve the new owner across restarts with %s generation",
  async (scenario) => {
    const document = crypto.randomUUID();
    const older = crypto.randomUUID();
    const newer = crypto.randomUUID();
    const generation = crypto.randomUUID();
    const nextGeneration = scenario === "same" ? generation : crypto.randomUUID();
    const created = Date.now() - 1000;
    const run = (phase: string) => {
      const result = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-",
          root,
          phase,
          document,
          generation,
          nextGeneration,
          older,
          newer,
          String(created),
        ],
        {
          cwd: import.meta.dirname,
          encoding: "utf8",
          timeout: 10000,
          input: ownerProcess,
        },
      );
      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      expect(result.status, result.stderr).toBe(0);
      return result;
    };
    const first = run("first");
    const second = run("second");
    const third = run("third");
    expect(new Set([first.pid, second.pid, third.pid]).size).toBe(3);

    const { history, current, strict, old } = JSON.parse(third.stdout);
    expect(history).toMatchObject([
      { traceId: older, code: "ETIMEDOUT", stage: "embedding", result: "failed" },
      { traceId: newer, code: "knowledge_inference_failed", stage: "embedding", result: "failed" },
    ]);
    expect(current?.code).toBe("knowledge_inference_failed");
    expect(current).toEqual(history[1]);
    expect(strict).toEqual(current);
    expect(old).toBeUndefined();
    for (const value of [document, generation, nextGeneration])
      expect(third.stdout).not.toContain(value);
  },
);

test.each(["during", "after"])(
  "hourly recovery after a startup read failure protects attempts started %s the outage",
  async (when) => {
    vi.useFakeTimers();
    const previous = new DiagnosticStore(root);
    await previous.ready();
    const parse = previous.start({});
    parse.enter("parse");
    const embedding = previous.start({});
    embedding.enter("embedding");
    await previous.close();
    const restore = block();
    const store = new DiagnosticStore(root);
    await store.ready();
    const startActive = () => {
      const trace = store.start({ created: Date.now() - 60000 });
      trace.enter("embedding");
      return trace.summary()!.traceId;
    };
    try {
      await store.maintain();
      const bufferedId = when === "during" ? startActive() : undefined;
      restore();
      const active = bufferedId ?? startActive();
      vi.advanceTimersByTime(3600000);
      await store.ready();
      // Read files directly so no store query can flush a delayed update.
      const read = (id: string) => records().findLast((row) => row.traceId === id);

      expect(read(active)).toBeUndefined();
      expect(JSON.parse(readFileSync(join(directory, "pending.json"), "utf8"))).toMatchObject([
        { traceId: active, stage: "embedding" },
      ]);
      for (const trace of [parse, embedding]) {
        const { traceId, stage } = trace.summary()!;
        expect.soft(read(traceId)).toMatchObject({
          result: "failed",
          code: "interrupted",
          stage,
          stages: { [stage]: { status: "failed" } },
        });
      }
    } finally {
      await store.close();
    }
  },
);

test("retains every unexpired attempt in memory beyond 512 records", async () => {
  const store = new DiagnosticStore();
  for (let i = 0; i < 513; i++) store.start({ bytes: i }).finish();
  expect(store.list()).toHaveLength(513);
  expect(store.list().some((row) => row.bytes === 0)).toBe(true);
  expect(store.list().some((row) => row.bytes === 512)).toBe(true);
});

test("captures safe PDF causes and separates cancellation from faults", async () => {
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({ type: "pdf" });
  trace.enter("parse");
  trace.page(4);
  trace.fail(Object.assign(new Error("hidden"), { name: "InvalidPDFException" }));
  expect(store.list()[0]).toMatchObject({ page: 4, code: "InvalidPDFException", schemaVersion: 1 });
  const other = store.start({});
  other.fail(new DOMException("cancel", "AbortError"));
  expect(other.summary()?.result).toBe("cancelled");
  await store.close();
});

test("rollback supersedes index completion and never recreates a cleared report", async () => {
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({});
  trace.enter("chunk");
  trace.finish();
  trace.rollback();
  trace.finish();
  expect(store.list()[0]).toMatchObject({
    result: "cancelled",
    code: "rolled_back",
    stage: "chunk",
  });
  await store.clear();
  trace.rollback();
  expect(store.list()).toEqual([]);
  await store.close();
});

test("keeps all failures across restart and transfer retries", async () => {
  const store = new DiagnosticStore(root);
  await store.ready();
  for (let i = 0; i < 515; i++)
    store.start({ module: "voice", bytes: i }).fail(new Error("ENOSPC"));
  await store.close();
  expect(records()).toHaveLength(515);
  if (process.platform !== "win32")
    expect(statSync(join(directory, files()[0]!)).mode & 0o077).toBe(0);

  const next = new DiagnosticStore(root);
  await next.ready();
  expect(next.list()).toHaveLength(515);
  const trace = next.start({ module: "voice" });
  trace.enter("download");
  trace.fail(new Error("download_size_invalid"));
  expect(trace.summary()?.code).toBe("download_size_invalid");
  await next.close();
});

test("coalesces download progress into a minimal checkpoint and rotates failures at UTC midnight", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-30T23:59:56Z"));
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({ module: "voice" });
  trace.enter("download");
  const read = (date: string) => readFileSync(join(directory, date + ".jsonl"), "utf8");
  const checkpoint = join(directory, "pending.json");
  try {
    store.start({}).fail(new Error("ENOMEM"));
    vi.advanceTimersByTime(1000);
    await store.ready();
    await vi.waitFor(() =>
      expect(JSON.parse(read("2026-06-30"))).toMatchObject({ code: "ENOMEM" }),
    );
    const prefix = read("2026-06-30");
    await vi.waitFor(() => expect(existsSync(checkpoint)).toBe(true));
    const original = statSync(checkpoint);
    trace.transfer({ component: "engine", received: 20, total: 100, retries: 0 }, true);
    trace.transfer({ component: "engine", received: 50, total: 100, retries: 0 }, true);
    expect(read("2026-06-30")).toBe(prefix);
    store.start({}).fail(new Error("ENOSPC"));
    vi.advanceTimersByTime(1000);
    await store.ready();
    await vi.waitFor(() => expect(read("2026-06-30").trim().split("\n")).toHaveLength(2));
    expect(read("2026-06-30").startsWith(prefix)).toBe(true);
    expect(statSync(checkpoint).ino).toBe(original.ino);
    expect(readFileSync(checkpoint, "utf8")).not.toContain("received");
    vi.setSystemTime(new Date("2026-07-01T00:00:01Z"));
    trace.fail(new Error("private-marker"));
  } finally {
    await store.close();
  }
  expect(read("2026-07-01")).not.toContain("private-marker");
  expect(JSON.parse(read("2026-07-01"))).toEqual(trace.summary());
  expect(JSON.parse(read("2026-07-01")).transfer.received).toBe(50);
  expect(existsSync(checkpoint)).toBe(false);
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  expect(next.list(trace.summary()!.traceId)).toEqual([trace.summary()]);
  expect(next.list()).toHaveLength(3);
  await next.close();
});

test("removes fully expired days and abandoned temporary files even on an idle restart", async () => {
  vi.useFakeTimers();
  const previous = new DiagnosticStore(root);
  await previous.ready();
  previous.start({}).fail(new Error("ENOSPC"));
  await previous.close();
  writeFileSync(join(directory, files()[0]! + ".tmp"), "torn");
  vi.advanceTimersByTime(10 * 24 * 3600000);
  const store = new DiagnosticStore(root);
  await store.ready();
  await store.maintain();
  expect(files()).toEqual([]);
  await store.close();
});

test("a complete final record missing its newline cannot consume the next append", async () => {
  const previous = new DiagnosticStore(root);
  await previous.ready();
  previous.start({}).fail(new Error("ENOSPC"));
  await previous.close();
  const path = join(directory, files()[0]!);
  writeFileSync(path, readFileSync(path, "utf8").trimEnd());
  const store = new DiagnosticStore(root);
  await store.ready();
  store.start({}).fail(new Error("ENOSPC"));
  await store.close();
  expect(records()).toHaveLength(2);
});

test("clear unlinks an in-flight append and cannot resurrect a cleared retry", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const document = crypto.randomUUID();
  const trace = store.start({});
  trace.associate(document);
  trace.fail(new Error("ENOMEM"));
  vi.advanceTimersByTime(1000);
  await store.clear();
  trace.fail(new Error("ENOSPC"));
  const fresh = store.start({});
  fresh.fail(new Error("ENOSPC"));
  await store.close();
  await vi.advanceTimersByTimeAsync(2000);
  expect(records()).toEqual([fresh.summary()]);
  const next = new DiagnosticStore(root);
  await next.ready();
  expect(next.current(document)).toBeUndefined();
  await next.close();
});

test("keeps all appended failures through maintenance", async () => {
  vi.useFakeTimers();
  const previous = new DiagnosticStore(root);
  await previous.ready();
  for (let i = 0; i < 512; i++) previous.start({ bytes: i }).fail(new Error("ENOSPC"));
  await previous.close();
  const store = new DiagnosticStore(root);
  await store.ready();
  try {
    store.start({ bytes: 512 }).fail(new Error("ENOSPC"));
    expect(store.list()).toHaveLength(513);
    expect(store.list()[0]?.bytes).toBe(512);
    vi.advanceTimersByTime(1000);
    await store.ready();
    await vi.waitFor(() => expect(records()).toHaveLength(513));
    await store.maintain();
    expect(records()).toHaveLength(513);
    expect(records().some((row) => row.bytes === 0)).toBe(true);
  } finally {
    await store.close();
  }
});

test("writes only the failure day when a trace crosses midnight inside a batch", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-30T23:59:59.900Z"));
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({ type: "pdf" });
  trace.enter("parse");
  vi.advanceTimersByTime(200);
  trace.fail(new Error("ENOSPC"));
  await store.close();
  expect(files()).toEqual(["2026-05-01.jsonl"]);
  expect(records().map((row) => row.result)).toEqual(["failed"]);
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  expect(next.list()).toEqual([trace.summary()]);
  await next.close();
});

test("retries startup recovery on the first successful timer flush after a read outage", async () => {
  vi.useFakeTimers();
  const previous = new DiagnosticStore(root);
  await previous.ready();
  const abandoned = previous.start({});
  abandoned.enter("parse");
  await previous.close();
  const restore = block();
  const store = new DiagnosticStore(root);
  await store.ready();
  await store.maintain();
  const live = store.start({});
  live.enter("embedding");
  restore();
  vi.advanceTimersByTime(1000);
  await store.ready();
  expect(store.list(abandoned.summary()!.traceId)[0]?.code).toBe("interrupted");
  expect(store.list(live.summary()!.traceId)[0]?.result).toBe("running");
  await store.close();
});

test.each(["success", "cancelled", "rollback"])(
  "keeps fast %s attempts in memory without creating files",
  async (outcome) => {
    vi.useFakeTimers();
    const store = new DiagnosticStore(root);
    await store.ready();
    await store.maintain();
    const trace = store.start({ type: "pdf" });
    if (outcome === "success") trace.finish();
    else if (outcome === "rollback") trace.rollback();
    else trace.fail(new DOMException("cancel", "AbortError"));
    vi.advanceTimersByTime(1000);
    await store.ready();
    expect(store.list()).toEqual([trace.summary()]);
    await store.close();
    expect(files()).toEqual([]);
    const restarted = new DiagnosticStore(root);
    await restarted.ready();
    expect(restarted.list()).toEqual([]);
    await restarted.close();
  },
);

test.each(["success", "cancelled", "failed", "interrupted", "clear"])(
  "retires minimal checkpoints on %s",
  async (outcome) => {
    vi.useFakeTimers();
    const store = new DiagnosticStore(root);
    await store.ready();
    const document = crypto.randomUUID();
    const generation = crypto.randomUUID();
    const trace = store.start({ type: "pdf", bytes: 12345, client: "desktop" });
    trace.associate(document, generation);
    trace.page(3);
    trace.enter("ocr");
    vi.advanceTimersByTime(1000);
    await store.ready();
    expect(files()).toEqual(["pending.json"]);
    const raw = readFileSync(join(directory, "pending.json"), "utf8");
    expect(raw).not.toContain(document);
    expect(raw).not.toContain(generation);
    const { traceId, created } = trace.summary()!;
    expect(JSON.parse(raw)).toEqual([
      {
        traceId,
        created,
        module: "knowledge",
        stage: "ocr",
        links: [
          {
            document: expect.stringMatching(/^[a-f0-9]{64}$/),
            generation: expect.stringMatching(/^[a-f0-9]{64}$/),
          },
        ],
      },
    ]);
    if (outcome === "success") trace.finish();
    if (outcome === "cancelled") trace.fail(new DOMException("cancel", "AbortError"));
    if (outcome === "failed") trace.fail(new Error("ENOSPC"));
    if (outcome === "clear") await store.clear();
    if (outcome !== "clear")
      expect(store.current(document, { generation })).toEqual(trace.summary());
    await store.close();
    const next = new DiagnosticStore(root);
    await next.ready();
    await next.maintain();
    if (outcome === "failed" || outcome === "interrupted") {
      expect(next.current(document, { generation })).toMatchObject({
        traceId,
        stage: "ocr",
        result: "failed",
        code: outcome === "failed" ? "ENOSPC" : "interrupted",
      });
      if (outcome === "failed") expect(next.list()).toEqual([trace.summary()]);
      expect(records()).toHaveLength(1);
      expect(records()[0].result).toBe("failed");
      expect(files()).toHaveLength(1);
    } else {
      expect(next.list()).toEqual([]);
      expect(files()).toEqual([]);
    }
    await next.close();
  },
);

test("a successful retry retires the stored owner and keeps the older failure in history", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const document = crypto.randomUUID();
  const old = store.start({});
  old.associate(document);
  old.fail(new Error("ENOSPC"));
  await store.close();
  const next = new DiagnosticStore(root);
  await next.ready();
  const retry = next.start({});
  retry.associate(document);
  retry.finish();
  expect(next.current(document)).toEqual(retry.summary());
  await next.close();
  const reopened = new DiagnosticStore(root);
  await reopened.ready();
  await reopened.maintain();
  expect(reopened.current(document)).toBeUndefined();
  expect(reopened.list()).toEqual([old.summary()]);
  expect(records()).toEqual([old.summary()]);
  await reopened.close();
});

test("a persisted failure that is rolled back does not survive restart", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({});
  trace.fail(new Error("ENOSPC"));
  vi.advanceTimersByTime(1000);
  await store.ready();
  trace.rollback();
  expect(store.list()[0]?.result).toBe("cancelled");
  await store.close();
  expect(files()).toEqual([]);
});

test("drops legacy successes and cancellations while recovering old running snapshots", async () => {
  const old = new DiagnosticStore();
  const trace = old.start({});
  trace.finish();
  old.start({}).rollback();
  old.start({}).enter("parse");
  old.start({}).fail(new Error("ENOMEM"));
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, new Date().toISOString().slice(0, 10) + ".jsonl"),
    old
      .list()
      .map((row) => JSON.stringify(row))
      .join("\n") + "\n",
  );
  const store = new DiagnosticStore(root);
  await store.ready();
  await store.maintain();
  expect(
    store
      .list()
      .map((row) => row.code)
      .sort(),
  ).toEqual(["ENOMEM", "interrupted"]);
  await store.close();
  expect(records().map((row) => row.result)).toEqual(["failed", "failed"]);
});

test("keeps a saved failure over a stale checkpoint after a crash", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({ type: "pdf" });
  trace.enter("ocr");
  vi.advanceTimersByTime(1000);
  await store.ready();
  const path = join(directory, "pending.json");
  const stale = readFileSync(path);
  trace.fail(new Error("ENOSPC"));
  await store.close();
  writeFileSync(path, stale);
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  expect(next.list()).toEqual([trace.summary()]);
  expect(existsSync(path)).toBe(false);
  await next.close();
});

test("removes finished checkpoints on the timer while leaving other attempts recoverable", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  await store.ready();
  const first = store.start({});
  const second = store.start({ module: "voice" });
  vi.advanceTimersByTime(1000);
  await store.ready();
  first.finish();
  second.enter("download");
  vi.advanceTimersByTime(1000);
  await store.ready();
  const pending = join(directory, "pending.json");
  expect(JSON.parse(readFileSync(pending, "utf8"))).toEqual([
    {
      traceId: second.summary()!.traceId,
      created: second.summary()!.created,
      module: "voice",
      stage: "download",
    },
  ]);
  second.fail(new DOMException("cancel", "AbortError"));
  vi.advanceTimersByTime(1000);
  await store.ready();
  expect(files()).toEqual([]);
  expect(store.list()).toHaveLength(2);
  await store.close();
});

test("later successes do not evict an unrelated failure or its document link", async () => {
  vi.useFakeTimers();
  const previous = new DiagnosticStore(root);
  await previous.ready();
  const old = previous.start({});
  const document = crypto.randomUUID();
  old.associate(document);
  old.fail(new Error("ENOSPC"));
  await previous.close();
  const store = new DiagnosticStore(root);
  await store.ready();
  for (let i = 0; i < 512; i++) {
    const trace = store.start({});
    trace.associate(crypto.randomUUID());
    trace.finish();
  }
  expect(store.list(old.summary()!.traceId)).toEqual([old.summary()]);
  expect(store.current(document)).toEqual(old.summary());
  await store.close();
  const next = new DiagnosticStore(root);
  await next.ready();
  await next.maintain();
  expect(next.current(document)).toEqual(old.summary());
  expect(next.list()).toEqual([old.summary()]);
  await next.close();
});

test("restores the entire daily file and checkpoints larger than 4 MiB", async () => {
  const previous = new DiagnosticStore(root);
  await previous.ready();
  const first = previous.start({});
  first.fail(new Error("ENOSPC"));
  const last = previous.start({});
  last.fail(new Error("ENOSPC"));
  const running = previous.start({});
  await previous.close();
  const path = join(directory, files().find((name) => name.endsWith(".jsonl"))!);
  const [head, tail] = readFileSync(path, "utf8").trimEnd().split("\n");
  const padding = " ".repeat(4 * 1024 * 1024);
  writeFileSync(path, head + "\n" + padding + tail + "\n");
  const pending = join(directory, "pending.json");
  writeFileSync(pending, "[" + padding + readFileSync(pending, "utf8").slice(1));
  const next = new DiagnosticStore(root);
  try {
    await next.maintain();
    expect(next.list(first.summary()!.traceId)).toEqual([first.summary()]);
    expect(next.list(last.summary()!.traceId)).toEqual([last.summary()]);
    expect(next.list(running.summary()!.traceId)[0]?.code).toBe("interrupted");
  } finally {
    await next.close();
  }
});

test("performs diagnostic file operations outside the calling thread", async () => {
  const { DailyFiles } = await import("./daily-files");
  const calls = (["read", "replace", "saveCheckpoints", "appendSync"] as const).map((key) =>
    vi.spyOn(DailyFiles.prototype, key),
  );
  try {
    const store = new DiagnosticStore(root);
    await store.maintain();
    const trace = store.start({});
    trace.fail(new Error("ENOSPC"));
    expect(store.list()).toEqual([trace.summary()]);
    await store.close();
    expect(records()).toEqual([trace.summary()]);
    const next = new DiagnosticStore(root);
    await next.maintain();
    expect(next.list()).toEqual([trace.summary()]);
    await next.clear();
    await next.close();
    expect(files()).toEqual([]);
    for (const call of calls) expect(call).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});

test("accepts attempts while the worker restores history and fences a concurrent clear", async () => {
  const previous = new DiagnosticStore(root);
  previous.start({}).fail(new Error("ENOMEM"));
  await previous.close();
  const store = new DiagnosticStore(root);
  const recovery = store.maintain();
  const live = store.start({});
  live.enter("parse");
  expect(store.list()).toEqual([live.summary()]);
  await recovery;
  expect(store.list()).toHaveLength(2);
  expect(store.list(live.summary()!.traceId)[0]?.result).toBe("running");
  await store.close();
  const clearing = new DiagnosticStore(root);
  const startup = clearing.maintain();
  const removed = clearing.clear();
  const fresh = clearing.start({});
  fresh.fail(new Error("ENOSPC"));
  await Promise.all([startup, removed]);
  await clearing.close();
  expect(records()).toEqual([fresh.summary()]);
});

test("reports a failed worker clear without losing the in-memory failure", async () => {
  const store = new DiagnosticStore(root);
  await store.maintain();
  const trace = store.start({});
  trace.fail(new Error("ENOSPC"));
  const restore = block();
  try {
    await expect(store.clear()).rejects.toThrow();
    expect(store.list()).toEqual([trace.summary()]);
  } finally {
    restore();
    await store.close();
  }
  expect(records()).toEqual([trace.summary()]);
});

test("a client ID supplied before hydration cannot replace a saved failure", async () => {
  const previous = new DiagnosticStore(root);
  await previous.maintain();
  const traceId = crypto.randomUUID();
  previous.start({ traceId }).fail(new Error("ENOSPC"));
  await previous.close();
  const store = new DiagnosticStore(root);
  const current = store.start({ traceId });
  current.fail(new Error("ENOMEM"));
  await store.maintain();
  expect(store.list(traceId)[0]?.code).toBe("ENOSPC");
  expect(store.list()).toHaveLength(2);
  await store.close();
});

test("failure snapshots survive Worker persistence without leaking details into pending checkpoints", async () => {
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({ type: "pdf" });
  expect(trace.summary()?.resources).toBeUndefined();
  trace.fail(new Error("Invalid PDF structure."));
  const row = trace.summary()!;
  await store.close();
  expect(row.resources?.diskFreeMiB).toBeGreaterThanOrEqual(0);
  expect(row.resources?.diskSampledAt).toBeGreaterThan(0);
  expect(row.exceptions?.[0]?.message).toBe("Invalid PDF structure.");
  expect(records()).toEqual([row]);
  const reopened = new DiagnosticStore(root);
  await reopened.ready();
  expect(reopened.list()).toEqual([row]);
  await reopened.close();
});

test("restores the parent ID of interrupted components without detailed transfer data", async () => {
  const parentTraceId = crypto.randomUUID();
  const store = new DiagnosticStore(root);
  await store.ready();
  const trace = store.start({ module: "voice", parentTraceId });
  trace.enter("download");
  trace.transfer({ component: "asr", received: 100, total: 200, retries: 1 }, true);
  await store.close();
  const pending = readFileSync(join(directory, "pending.json"), "utf8");
  expect(pending).not.toContain("received");
  const next = new DiagnosticStore(root);
  try {
    await next.maintain();
    expect(next.list()[0]).toMatchObject({ parentTraceId, code: "interrupted" });
  } finally {
    await next.close();
  }
});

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
  (stage) => {
    const store = new DiagnosticStore(root);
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
    store.close();
    expect(records()).toEqual([row]);
    expect(JSON.stringify(records())).not.toContain("private-marker");
  },
);

test("recovers interrupted work and expires at exactly 168 hours from creation", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  store.start({}).enter("parse");
  vi.advanceTimersByTime(1000);
  store.close();
  const next = new DiagnosticStore(root);
  next.maintain();
  expect(next.list()[0]).toMatchObject({ code: "interrupted", stage: "parse" });
  vi.advanceTimersByTime(168 * 3600000 - 1001);
  expect(next.list()).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(next.list()).toEqual([]);
  next.close();
});

test("clear prevents resurrection and failed persistence does not mask import errors", () => {
  const store = new DiagnosticStore(root);
  const trace = store.start({});
  store.clear();
  trace.fail(new Error());
  expect(store.list()).toEqual([]);
  const restore = block();
  const broken = new DiagnosticStore(root);
  try {
    expect(() => broken.start({}).fail(new Error())).not.toThrow();
  } finally {
    broken.close();
    restore();
  }
});

test("removes expired rows on offline restart and on the hourly timer", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  store.start({}).finish();
  store.close();
  expect(records()).toHaveLength(1);
  vi.advanceTimersByTime(169 * 3600000);
  const next = new DiagnosticStore(root);
  next.maintain();
  expect(files()).toEqual([]);

  next.start({}).finish();
  vi.advanceTimersByTime(168 * 3600000);
  expect(files()).toEqual([]);
  next.close();
});

test("ignores hostile fields in persisted snapshots before returning any data", () => {
  const store = new DiagnosticStore(root);
  store.start({ type: "pdf" }).finish();
  const original = store.list()[0]!;
  store.close();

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
  expect(next.list()).toHaveLength(1);
  expect(JSON.stringify(next.list())).not.toContain("private-marker");
  next.start({}).finish();
  next.close();
  expect(records()).toHaveLength(2);
  expect(readFileSync(file, "utf8")).not.toContain(marker);
});

test("clear fences an initial write blocked by an unavailable directory", () => {
  const store = new DiagnosticStore(root);
  store.start({}).finish();
  const restore = block();

  const trace = store.start({});
  const id = crypto.randomUUID();
  trace.associate(id);
  restore();

  store.clear();
  trace.fail(new Error("ENOSPC"));
  expect(store.current(id)).toBeUndefined();
  expect(store.list()).toEqual([]);
  expect(trace.summary()).toBeUndefined();
});

test("failed terminal writes remain visible and retry before startup recovery", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  const trace = store.start({});
  trace.enter("embedding");
  const restore = block();

  try {
    trace.fail(new Error("ENOSPC"));
    vi.advanceTimersByTime(1000);
    expect(store.list()[0]).toMatchObject({ result: "failed", code: "ENOSPC" });
  } finally {
    restore();
    store.close();
  }
  const next = new DiagnosticStore(root);
  next.maintain();
  expect(next.list()[0]?.code).toBe("ENOSPC");
  next.close();
});

test.each([
  "knowledge_integrity_failed",
  "knowledge_runtime_missing",
  "knowledge_inference_failed",
  "knowledge_invalid_ocr_output",
  "knowledge_invalid_page",
])("keeps safe nested cause %s", (code) => {
  const store = new DiagnosticStore(root);
  const trace = store.start({});
  trace.enter("ocr");
  trace.fail(
    new Error("knowledge_ocr_failed", {
      cause: new Error(code, { cause: new Error("private-marker") }),
    }),
  );
  expect(trace.summary()?.causes).toEqual(["knowledge_ocr_failed", code]);
  store.close();
});

test("current attempt survives late completion and reload without exposing links", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  const id = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const old = store.start({});
  old.associate(id, generation);
  const current = store.start({});
  current.associate(id, generation);
  current.finish();
  old.fail(new Error("ENOSPC"));
  store.close();
  expect(JSON.stringify(records())).not.toContain(id);
  expect(JSON.stringify(records())).not.toContain(generation);
  const next = new DiagnosticStore(root);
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
  next.maintain();
  next.close();
  expect(files()).toEqual([]);
});

test("temporary links and summaries expire and cannot return after clear", () => {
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
  store.clear();
  next.associate(id);
  next.fail(new Error("ENOMEM"));
  expect(store.current(id)).toBeUndefined();
  expect(next.summary()).toBeUndefined();
  expect(store.list()).toEqual([]);
});

test.each(["failed", "success"])(
  "recovers %s when the directory recovers just before close",
  (result) => {
    vi.useFakeTimers();
    const store = new DiagnosticStore(root);
    const trace = store.start({});
    trace.enter("embedding");
    const restore = block();

    try {
      if (result === "failed") trace.fail(new Error("knowledge_integrity_failed"));
      else trace.finish();
      vi.advanceTimersByTime(1000);
    } finally {
      restore();
      store.close();
    }
    const next = new DiagnosticStore(root);
    next.maintain();
    try {
      expect(next.list()).toEqual([trace.summary()]);
      next.clear();
    } finally {
      next.close();
    }
    const reopened = new DiagnosticStore(root);
    reopened.maintain();
    expect(reopened.list()).toEqual([]);
    reopened.close();
  },
);

test("reused client trace IDs cannot overwrite an earlier attempt", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  const traceId = crypto.randomUUID();
  const first = store.start({ traceId });
  const second = store.start({ traceId });
  second.finish();
  first.fail(new Error("ENOMEM"));
  expect(second.summary()?.traceId).not.toBe(traceId);
  expect(store.list()).toHaveLength(2);
  expect(store.list(traceId)[0]?.code).toBe("ENOMEM");
});

test.each(["same", "different", "late completion"])(
  "buffered ownership survives restart with %s generation",
  (scenario) => {
    vi.useFakeTimers();
    const store = new DiagnosticStore(root);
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
      store.close();
    }
    const next = new DiagnosticStore(root);
    next.maintain();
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
      next.close();
    }
  },
);

test.each(["clear", "expiry"])("buffered ownership cannot return after %s", (action) => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  store.start({}).finish();
  const document = crypto.randomUUID();
  const restore = block();

  try {
    const trace = store.start({});
    trace.associate(document, crypto.randomUUID());
    trace.finish();
    expect(store.current(document)).toEqual(trace.summary());
  } finally {
    restore();
    store.close();
  }
  if (action === "clear") new DiagnosticStore(root).clear();
  else vi.advanceTimersByTime(168 * 3600000);
  const next = new DiagnosticStore(root);
  next.maintain();
  try {
    expect(next.current(document)).toBeUndefined();
    expect(next.list()).toEqual([]);
    expect(files()).toEqual([]);
  } finally {
    next.close();
  }
});

test("buffered ownership expiry cannot reveal a superseded attempt with a later client timestamp", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  const document = crypto.randomUUID();
  const first = store.start({});
  first.associate(document);
  first.finish();
  const restore = block();

  try {
    const second = store.start({ created: Date.now() - 1000 });
    second.associate(document);
    second.finish();
    expect(store.current(document)).toEqual(second.summary());
  } finally {
    restore();
    store.close();
  }
  vi.advanceTimersByTime(168 * 3600000 - 1000);
  const next = new DiagnosticStore(root);
  next.maintain();
  try {
    expect(next.list()).toEqual([first.summary()]);
    expect(next.current(document)).toBeUndefined();
  } finally {
    next.close();
  }
});

test("temporary directory failures cannot replay an older owner over a newer attempt", () => {
  vi.useFakeTimers();
  const document = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const store = new DiagnosticStore(root);
  store.start({}).finish();
  store.clear();
  const restore = block();

  const first = store.start({});
  try {
    first.associate(document, generation);
    first.enter("embedding");
    first.fail(new Error("ETIMEDOUT"));
  } finally {
    restore();
    store.close();
  }
  const restoreDirectory = block();

  const next = new DiagnosticStore(root);
  next.maintain();
  const second = next.start({ created: Date.now() - 1000 });
  try {
    second.associate(document, generation);
    second.enter("embedding");
    second.fail(new Error("knowledge_inference_failed"));
    expect(next.current(document)).toEqual(second.summary());
  } finally {
    restoreDirectory();
    next.close();
  }
  const reopened = new DiagnosticStore(root);
  reopened.maintain();
  try {
    expect(reopened.list()).toHaveLength(2);
    expect(reopened.list()).toEqual(expect.arrayContaining([first.summary(), second.summary()]));
    expect(reopened.current(document)?.code).toBe("knowledge_inference_failed");
    expect(reopened.current(document, { generation, traceId: second.summary()!.traceId })).toEqual(
      second.summary(),
    );
    expect(reopened.current(document, { traceId: first.summary()!.traceId })).toBeUndefined();
  } finally {
    reopened.close();
  }
});

test.each(["complete", "torn"])(
  "unavailable startup retries interrupted work without marking live attempts with a %s tail",
  (schema) => {
    vi.useFakeTimers();
    const previous = new DiagnosticStore(root);
    const abandoned = previous.start({});
    abandoned.enter("embedding");
    previous.close();
    if (schema === "torn") writeFileSync(join(directory, files()[0]!), "{", { flag: "a" });
    const restore = block();

    const current = new DiagnosticStore(root);
    try {
      current.maintain();
    } finally {
      restore();
    }
    try {
      const active = current.start({ created: Date.now() - 60000 });
      active.enter("parse");
      vi.advanceTimersByTime(3600000);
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
      current.close();
    }
  },
);

test.each(["before", "after"])(
  "expired ID reuse %s cleanup keeps only the new failure on restart",
  (timing) => {
    vi.useFakeTimers();
    const store = new DiagnosticStore(root);
    const traceId = crypto.randomUUID();
    const document = crypto.randomUUID();
    const old = store.start({ traceId });
    old.associate(document);
    old.fail(new Error("ETIMEDOUT"));
    vi.advanceTimersByTime(168 * 3600000);
    expect(old.summary()).toBeUndefined();
    if (timing === "after") store.maintain();
    try {
      const trace = store.start({ traceId });
      trace.enter("embedding");
      trace.fail(new Error("knowledge_inference_failed"));
      const fresh = trace.summary()!;
      expect(store.list(fresh.traceId)).toEqual([fresh]);
      expect(store.current(document)).toBeUndefined();
      store.close();
      const next = new DiagnosticStore(root);
      next.maintain();
      try {
        expect(next.list()).toEqual([fresh]);
        expect(next.current(document)).toBeUndefined();
      } finally {
        next.close();
      }
    } finally {
      store.close();
    }
  },
);

test("cleanup removes expired snapshots from part of a day and preserves unrelated files", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  const stale = store.start({ created: Date.now() - 3600000 });
  stale.finish();
  const latest = store.start({});
  latest.finish();
  store.close();
  expect(records()).toHaveLength(2);
  writeFileSync(join(directory, "notes.txt"), "keep");
  writeFileSync(join(directory, "events.sqlite"), "legacy");
  vi.advanceTimersByTime(167 * 3600000);
  const next = new DiagnosticStore(root);
  next.maintain();
  expect(records()).toEqual([latest.summary()]);
  next.clear();
  expect(files()).toEqual(["events.sqlite", "notes.txt"]);
  next.close();
});

const ownerProcess = `

import { DiagnosticStore } from "./store.ts";
const [root, phase, id, generation, nextGeneration, older, newer, time] = process.argv.slice(2);
const store = new DiagnosticStore(root);

const fail = (traceId, generation, created, code) => {
  const trace = store.start({ traceId, created });
  trace.associate(id, generation);
  trace.enter("embedding");
  trace.fail(new Error(code));
};
if (phase === "first") {
  store.maintain();
  store.start({}).finish();
  store.clear();

  try {
    fail(older, generation, Number(time), "ETIMEDOUT");
  } finally {
    store.close();
  }
} else if (phase === "second") {
  store.maintain();

  try {
    fail(newer, nextGeneration, Number(time) - 10000, "knowledge_inference_failed");
  } finally {
    store.close();
  }
} else {
  store.maintain();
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
    store.close();
  }
}
`;

test.each(["same", "different"])(
  "three processes preserve the new owner across restarts with %s generation",
  (scenario) => {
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
  (when) => {
    vi.useFakeTimers();
    const previous = new DiagnosticStore(root);
    const parse = previous.start({});
    parse.enter("parse");
    const embedding = previous.start({});
    embedding.enter("embedding");
    previous.close();
    const restore = block();
    const store = new DiagnosticStore(root);
    const startActive = () => {
      const trace = store.start({ created: Date.now() - 60000 });
      trace.enter("embedding");
      return trace.summary()!.traceId;
    };
    try {
      store.maintain();
      const bufferedId = when === "during" ? startActive() : undefined;
      restore();
      const active = bufferedId ?? startActive();
      vi.advanceTimersByTime(3600000);
      // Read files directly so no store query can flush a delayed update.
      const read = (id: string) => records().findLast((row) => row.traceId === id);

      expect(read(active)).toMatchObject({ result: "running", stage: "embedding" });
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
      store.close();
    }
  },
);

test("bounds retained records and preserves the newest failure", () => {
  const store = new DiagnosticStore();
  for (let i = 0; i < 513; i++) store.start({ bytes: i }).finish();
  expect(store.list()).toHaveLength(512);
  expect(store.list().some((row) => row.bytes === 512)).toBe(true);
});

test("captures safe PDF causes and separates cancellation from faults", () => {
  const store = new DiagnosticStore(root);
  const trace = store.start({ type: "pdf" });
  trace.enter("parse");
  trace.page(4);
  trace.fail(Object.assign(new Error("hidden"), { name: "InvalidPDFException" }));
  expect(store.list()[0]).toMatchObject({ page: 4, code: "InvalidPDFException", schemaVersion: 1 });
  const other = store.start({});
  other.fail(new DOMException("cancel", "AbortError"));
  expect(other.summary()?.result).toBe("cancelled");
  store.close();
});

test("rollback supersedes index completion and never recreates a cleared report", () => {
  const store = new DiagnosticStore(root);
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
  store.clear();
  trace.rollback();
  expect(store.list()).toEqual([]);
});

test("caps durable history after restart and keeps failures visible through transfer retries", () => {
  const store = new DiagnosticStore(root);
  for (let i = 0; i < 515; i++) store.start({ module: "voice", bytes: i }).finish();
  store.close();
  expect(records()).toHaveLength(512);
  if (process.platform !== "win32")
    expect(statSync(join(directory, files()[0]!)).mode & 0o077).toBe(0);

  const next = new DiagnosticStore(root);
  const trace = next.start({ module: "voice" });
  trace.enter("download");
  trace.fail(new Error("download_size_invalid"));
  expect(trace.summary()?.code).toBe("download_size_invalid");
  next.close();
});

test("appends redacted checkpoints and rotates at UTC midnight during a download", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-30T23:59:56Z"));
  const store = new DiagnosticStore(root);
  const trace = store.start({ module: "voice" });
  trace.enter("download");
  const read = (date: string) => readFileSync(join(root, "diagnostics", date + ".jsonl"), "utf8");
  try {
    vi.advanceTimersByTime(1000);
    await vi.waitFor(() =>
      expect(JSON.parse(read("2026-06-30"))).toMatchObject({ stage: "download" }),
    );
    const prefix = read("2026-06-30");
    trace.transfer({ component: "engine", received: 20, total: 100, retries: 0 }, true);
    trace.transfer({ component: "engine", received: 50, total: 100, retries: 0 }, true);
    expect(read("2026-06-30")).toBe(prefix);
    vi.advanceTimersByTime(1000);
    await vi.waitFor(() => expect(read("2026-06-30").trim().split("\n")).toHaveLength(2));
    expect(read("2026-06-30").startsWith(prefix)).toBe(true);
    expect(JSON.parse(read("2026-06-30").trim().split("\n")[1]!)).toMatchObject({
      transfer: { received: 50 },
    });
    vi.setSystemTime(new Date("2026-07-01T00:00:01Z"));
    trace.fail(new Error("private-marker"));
  } finally {
    store.close();
  }
  expect(read("2026-07-01")).not.toContain("private-marker");
  expect(JSON.parse(read("2026-07-01"))).toEqual(trace.summary());
  const next = new DiagnosticStore(root);
  next.maintain();
  expect(next.list()).toEqual([trace.summary()]);
  next.close();
});

test("removes fully expired days and abandoned temporary files even on an idle restart", () => {
  vi.useFakeTimers();
  const previous = new DiagnosticStore(root);
  previous.start({}).finish();
  previous.close();
  writeFileSync(join(directory, files()[0]! + ".tmp"), "torn");
  vi.advanceTimersByTime(10 * 24 * 3600000);
  const store = new DiagnosticStore(root);
  store.maintain();
  expect(files()).toEqual([]);
  store.close();
});

test("a complete final record missing its newline cannot consume the next append", () => {
  const previous = new DiagnosticStore(root);
  previous.start({}).finish();
  previous.close();
  const path = join(directory, files()[0]!);
  writeFileSync(path, readFileSync(path, "utf8").trimEnd());
  const store = new DiagnosticStore(root);
  store.start({}).finish();
  store.close();
  expect(records()).toHaveLength(2);
});

test("clear unlinks an in-flight append and cannot resurrect a cleared retry", async () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  const document = crypto.randomUUID();
  const trace = store.start({});
  trace.associate(document);
  vi.advanceTimersByTime(1000);
  store.clear();
  trace.fail(new Error("ENOSPC"));
  const fresh = store.start({});
  fresh.finish();
  store.close();
  await vi.advanceTimersByTimeAsync(2000);
  expect(records()).toEqual([fresh.summary()]);
  const next = new DiagnosticStore(root);
  expect(next.current(document)).toBeUndefined();
  next.close();
});

test("keeps appending at capacity until maintenance compacts evicted reports", async () => {
  vi.useFakeTimers();
  const previous = new DiagnosticStore(root);
  for (let i = 0; i < 512; i++) previous.start({ bytes: i }).finish();
  previous.close();
  const store = new DiagnosticStore(root);
  try {
    store.start({ bytes: 512 }).finish();
    expect(store.list()).toHaveLength(512);
    expect(store.list()[0]?.bytes).toBe(512);
    vi.advanceTimersByTime(1000);
    await vi.waitFor(() => expect(records()).toHaveLength(513));
    store.maintain();
    expect(records()).toHaveLength(512);
    expect(records().some((row) => row.bytes === 0)).toBe(false);
  } finally {
    store.close();
  }
});

test("coalesces only within one UTC day when a trace crosses midnight inside a batch", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-30T23:59:59.900Z"));
  const store = new DiagnosticStore(root);
  const trace = store.start({ type: "pdf" });
  trace.enter("parse");
  vi.advanceTimersByTime(200);
  trace.fail(new Error("ENOSPC"));
  store.close();
  expect(files()).toEqual(["2026-04-30.jsonl", "2026-05-01.jsonl"]);
  expect(records().map((row) => row.result)).toEqual(["running", "failed"]);
  const next = new DiagnosticStore(root);
  next.maintain();
  expect(next.list()).toEqual([trace.summary()]);
  next.close();
});

test("retries startup recovery on the first successful timer flush after a read outage", () => {
  vi.useFakeTimers();
  const previous = new DiagnosticStore(root);
  const abandoned = previous.start({});
  abandoned.enter("parse");
  previous.close();
  const restore = block();
  const store = new DiagnosticStore(root);
  store.maintain();
  const live = store.start({});
  live.enter("embedding");
  restore();
  vi.advanceTimersByTime(1000);
  expect(store.list(abandoned.summary()!.traceId)[0]?.code).toBe("interrupted");
  expect(store.list(live.summary()!.traceId)[0]?.result).toBe("running");
  store.close();
});

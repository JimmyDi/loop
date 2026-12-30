import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, vi, afterEach } from "vitest";
import { DiagnosticStore } from "./store";

const root = mkdtempSync(join(import.meta.dirname, ".diagnostic-"));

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
    expect(
      readFileSync(join(root, "diagnostics", "events.sqlite")).includes("private-marker"),
    ).toBe(false);
  },
);

test("recovers interrupted work and expires at exactly 168 hours from creation", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  store.start({}).enter("parse");
  vi.advanceTimersByTime(1000);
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
  const broken = new DiagnosticStore(join(root, "diagnostics", "events.sqlite"));
  try {
    expect(() => broken.start({}).fail(new Error())).not.toThrow();
  } finally {
    broken.close();
  }
});

test("removes expired rows on offline restart and on the hourly timer", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  store.start({}).finish();
  vi.advanceTimersByTime(169 * 3600000);
  store.maintain();
  const count = () => {
    const db = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
    try {
      return db.prepare("SELECT count(*) AS n FROM events").get()?.n;
    } finally {
      db.close();
    }
  };
  expect(count()).toBe(0);
  store.start({}).finish();
  vi.advanceTimersByTime(168 * 3600000);
  expect(count()).toBe(0);
  store.close();
});

test("ignores hostile fields in persisted snapshots before returning any data", () => {
  const store = new DiagnosticStore(root);
  store.start({ type: "pdf" }).finish();
  const original = store.list()[0]!;
  const db = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  try {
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
    db.prepare("UPDATE events SET body=?").run(JSON.stringify(poisoned));
  } finally {
    db.close();
  }
  expect(store.list()).toHaveLength(1);
  expect(JSON.stringify(store.list())).not.toContain("private-marker");
});

test("clear fences an initial write blocked by a second connection", () => {
  const store = new DiagnosticStore(root);
  store.start({}).finish();
  const lock = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  lock.exec("BEGIN IMMEDIATE");
  const trace = store.start({});
  const id = crypto.randomUUID();
  trace.associate(id);
  lock.exec("ROLLBACK");
  lock.close();
  store.clear();
  trace.fail(new Error("ENOSPC"));
  expect(store.current(id)).toBeUndefined();
  expect(store.list()).toEqual([]);
  expect(trace.summary()).toBeUndefined();
});

test("locked terminal writes remain visible and flush before startup recovery", () => {
  const store = new DiagnosticStore(root);
  const trace = store.start({});
  trace.enter("embedding");
  const lock = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  lock.exec("BEGIN IMMEDIATE");
  try {
    trace.fail(new Error("ENOSPC"));
    expect(store.list()[0]).toMatchObject({ result: "failed", code: "ENOSPC" });
  } finally {
    lock.exec("ROLLBACK");
    lock.close();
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
  const db = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  try {
    expect(db.prepare("SELECT count(*) AS n FROM current_attempts").get()?.n).toBe(0);
  } finally {
    db.close();
  }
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

test.each(["failed", "success"])("recovers %s even if the writer closes while locked", (result) => {
  const store = new DiagnosticStore(root);
  const trace = store.start({});
  trace.enter("embedding");
  const lock = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  lock.exec("BEGIN IMMEDIATE");
  try {
    if (result === "failed") trace.fail(new Error("knowledge_integrity_failed"));
    else trace.finish();
    store.close();
  } finally {
    lock.exec("ROLLBACK");
    lock.close();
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
});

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
  "locked ownership survives restart with %s generation",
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
    const lock = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
    lock.exec("BEGIN IMMEDIATE");
    const second = store.start({});
    try {
      second.associate(document, nextGeneration);
      second.enter("embedding");
      second.fail(new Error("knowledge_runtime_missing"));
      if (scenario === "late completion") failFirst();
      expect(store.current(document)).toEqual(second.summary());
    } finally {
      store.close();
      lock.exec("ROLLBACK");
      lock.close();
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

test.each(["clear", "expiry"])("locked ownership cannot return after %s", (action) => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  store.start({}).finish();
  const document = crypto.randomUUID();
  const lock = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  lock.exec("BEGIN IMMEDIATE");
  try {
    const trace = store.start({});
    trace.associate(document, crypto.randomUUID());
    trace.finish();
    expect(store.current(document)).toEqual(trace.summary());
  } finally {
    store.close();
    lock.exec("ROLLBACK");
    lock.close();
  }
  if (action === "clear") new DiagnosticStore(root).clear();
  else vi.advanceTimersByTime(168 * 3600000);
  const next = new DiagnosticStore(root);
  next.maintain();
  try {
    expect(next.current(document)).toBeUndefined();
    expect(next.list()).toEqual([]);
    const db = new DatabaseSync(join(root, "diagnostics", "terminal.sqlite"));
    try {
      expect(db.prepare("SELECT count(*) AS n FROM pending_links").get()?.n).toBe(0);
    } finally {
      db.close();
    }
  } finally {
    next.close();
  }
});

test("locked ownership expiry cannot reveal a superseded attempt with a later client timestamp", () => {
  vi.useFakeTimers();
  const store = new DiagnosticStore(root);
  const document = crypto.randomUUID();
  const first = store.start({});
  first.associate(document);
  first.finish();
  const lock = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  lock.exec("BEGIN IMMEDIATE");
  try {
    const second = store.start({ created: Date.now() - 1000 });
    second.associate(document);
    second.finish();
    expect(store.current(document)).toEqual(second.summary());
  } finally {
    store.close();
    lock.exec("ROLLBACK");
    lock.close();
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

test("alternating locks cannot replay an older owner over a newer attempt", () => {
  vi.useFakeTimers();
  const document = crypto.randomUUID();
  const generation = crypto.randomUUID();
  const store = new DiagnosticStore(root);
  store.start({}).finish();
  store.clear();
  const lock = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  lock.exec("BEGIN IMMEDIATE");
  const first = store.start({});
  try {
    first.associate(document, generation);
    first.enter("embedding");
    first.fail(new Error("ETIMEDOUT"));
  } finally {
    store.close();
    lock.exec("ROLLBACK");
    lock.close();
  }
  const backup = new DatabaseSync(join(root, "diagnostics", "terminal.sqlite"));
  backup.exec("BEGIN IMMEDIATE");
  const next = new DiagnosticStore(root);
  next.maintain();
  const second = next.start({ created: Date.now() - 1000 });
  try {
    second.associate(document, generation);
    second.enter("embedding");
    second.fail(new Error("knowledge_inference_failed"));
    expect(next.current(document)).toEqual(second.summary());
  } finally {
    next.close();
    backup.exec("ROLLBACK");
    backup.close();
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

test.each(["existing", "legacy"])(
  "startup lock retries interrupted work without marking live attempts on %s databases",
  (schema) => {
    vi.useFakeTimers();
    const previous = new DiagnosticStore(root);
    const abandoned = previous.start({});
    abandoned.enter("embedding");
    previous.close();
    const lock = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
    if (schema === "existing")
      lock.exec(
        "CREATE TABLE IF NOT EXISTS applied_links(document TEXT PRIMARY KEY,traceId TEXT,created INTEGER)",
      );
    lock.exec("BEGIN IMMEDIATE");
    const current = new DiagnosticStore(root);
    try {
      current.maintain();
    } finally {
      lock.exec("ROLLBACK");
      lock.close();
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

test("alternating locks release replay receipts after backup cleanup becomes possible", () => {
  vi.useFakeTimers();
  const first = new DiagnosticStore(root);
  first.start({}).finish();
  first.clear();
  const main = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  main.exec("BEGIN IMMEDIATE");
  try {
    const trace = first.start({});
    trace.associate(crypto.randomUUID());
    trace.finish();
  } finally {
    first.close();
    main.exec("ROLLBACK");
  }
  const backup = new DatabaseSync(join(root, "diagnostics", "terminal.sqlite"));
  backup.exec("BEGIN IMMEDIATE");
  const second = new DiagnosticStore(root);
  try {
    second.maintain();
    backup.exec("ROLLBACK");
    vi.advanceTimersByTime(168 * 3600000);
    expect(second.list()).toEqual([]);
    expect(backup.prepare("SELECT count(*) AS n FROM pending_links").get()?.n).toBe(0);
    expect(main.prepare("SELECT count(*) AS n FROM applied_links").get()?.n).toBe(0);
  } finally {
    second.close();
    backup.close();
    main.close();
  }
});

const ownerProcess = `
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { DiagnosticStore } from "./store.ts";
const [root, phase, id, generation, nextGeneration, older, newer, time] = process.argv.slice(2);
const store = new DiagnosticStore(root);
const lock = (name, mode) => {
  const db = new DatabaseSync(join(root, "diagnostics", name));
  db.exec(mode);
  return db;
};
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
  const db = lock("events.sqlite", "BEGIN IMMEDIATE");
  try {
    fail(older, generation, Number(time), "ETIMEDOUT");
  } finally {
    store.close();
    db.exec("ROLLBACK");
    db.close();
  }
} else if (phase === "second") {
  const db = lock("terminal.sqlite", "BEGIN EXCLUSIVE");
  try {
    store.maintain();
  } finally {
    db.exec("ROLLBACK");
    db.close();
  }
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
  "three processes preserve the new owner across exclusive backup lock with %s generation",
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
    for (const name of ["events.sqlite", "terminal.sqlite"]) {
      const db = new DatabaseSync(join(root, "diagnostics", name));
      try {
        db.exec("BEGIN EXCLUSIVE; ROLLBACK");
      } finally {
        db.close();
      }
    }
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
  "hourly recovery after exclusive startup lock protects attempts started %s the lock",
  (when) => {
    vi.useFakeTimers();
    const previous = new DiagnosticStore(root);
    const parse = previous.start({});
    parse.enter("parse");
    const embedding = previous.start({});
    embedding.enter("embedding");
    previous.close();
    const db = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
    const store = new DiagnosticStore(root);
    const startActive = () => {
      const trace = store.start({ created: Date.now() - 60000 });
      trace.enter("embedding");
      return trace.summary()!.traceId;
    };
    try {
      db.exec("BEGIN EXCLUSIVE");
      store.maintain();
      const lockedId = when === "during" ? startActive() : undefined;
      db.exec("ROLLBACK");
      const active = lockedId ?? startActive();
      vi.advanceTimersByTime(3600000);
      // Read SQLite directly so no store query can flush a delayed update.
      const read = (id: string) =>
        JSON.parse(String(db.prepare("SELECT body FROM events WHERE id=?").get(id)?.body));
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
      db.exec("BEGIN EXCLUSIVE; ROLLBACK");
    } finally {
      db.close();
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
  const db = new DatabaseSync(join(root, "diagnostics", "events.sqlite"));
  try {
    expect(db.prepare("SELECT count(*) AS n FROM events").get()?.n).toBe(512);
  } finally {
    db.close();
  }
  const next = new DiagnosticStore(root);
  const trace = next.start({ module: "voice" });
  trace.enter("download");
  trace.fail(new Error("download_size_invalid"));
  expect(trace.summary()?.code).toBe("download_size_invalid");
  next.close();
});

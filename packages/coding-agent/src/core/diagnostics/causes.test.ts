import { expect, test } from "vitest";
import { DiagnosticStore } from "./store";
import { project } from "./record";

test.each([
  "voice_engine_integrity_failed",
  "voice_resource_asset_unavailable",
  "voice_engine_probe_failed",
])("preserves %s and its nested exception chain", (code) => {
  const store = new DiagnosticStore();
  const trace = store.start({ module: "voice" });
  const root = Object.assign(new Error("ENOSPC: no space left on device, open 'private-marker'"), {
    code: "ENOSPC",
    stack:
      "Error: private-marker\n    at secret (file:///private-marker/knowledge/pdf.ts:31:4)\n    at /private-marker/user.js:42:7",
  });
  let error: Error = root;
  for (let index = 0; index < 7; index++) error = new Error("private-marker", { cause: error });
  trace.fail(new Error(code, { cause: error }));
  const row = store.list()[0]!;
  expect(row.code).toBe(code);
  expect(row.causes).toEqual([code, "ENOSPC"]);
  expect(row.exceptions).toHaveLength(9);
  expect(row.exceptions?.at(-1)).toMatchObject({
    code: "ENOSPC",
    message: "No space left on device",
    stack: ["pdf.ts:31:4", "external:42:7"],
  });
  expect(JSON.stringify(row)).not.toMatch(/private-marker|user.js|secret/);
  expect(row.resources?.rssMiB).toBeGreaterThan(0);
  expect(row.resources?.freeMemoryMiB).toBeGreaterThanOrEqual(0);
  expect(project(row)).toEqual(row);
});

test("redacts untrusted stored details and survives cyclic causes, aggregate errors and throwing getters", () => {
  const trace = new DiagnosticStore().start({});
  const inner = new Error("Invalid inference output");
  const cyclic = new AggregateError(
    [inner, Object.assign(new Error("private-marker"), { code: "EACCES" })],
    "private-marker",
  );
  cyclic.cause = cyclic;
  Object.defineProperty(cyclic, "stack", {
    get() {
      throw Error("private-marker");
    },
  });
  trace.fail(cyclic);
  const row = trace.summary()!;
  expect(row.causes).toEqual(["knowledge_inference_failed", "EACCES"]);
  expect(row.exceptions?.map((e) => e.parent)).toEqual([undefined, 0, 0]);
  expect(row.exceptions?.[1]?.message).toBe("Invalid inference output");
  const poison = {
    ...row,
    exceptions: [
      {
        name: "private-marker",
        message: "private-marker",
        stack: ["private-marker:1:2"],
        code: "private-marker",
      },
    ],
    resources: { rssMiB: "private-marker" },
    parentTraceId: "private-marker",
  };
  expect(JSON.stringify(project(poison as unknown as typeof row))).not.toContain("private-marker");
});

test("one cancelled sibling does not hide a failure in an aggregate", () => {
  const trace = new DiagnosticStore().start({ module: "voice" });
  trace.fail(new AggregateError([new DOMException("cancel", "AbortError"), new Error("EIO")]));
  expect(trace.summary()).toMatchObject({
    result: "failed",
    code: "EIO",
    causes: ["AbortError", "EIO"],
  });
});

test("captures recognized import messages and skips sparse or unreadable aggregate members", () => {
  const group = new AggregateError([], "private-marker");
  Object.defineProperty(group.errors, 0, {
    enumerable: true,
    get() {
      throw new Error("private-marker");
    },
  });
  group.errors[10] = new Error("Invalid passage count");
  group.errors[12] = Object.assign(new Error("database is locked: private-marker"), {
    code: "ERR_SQLITE_ERROR",
  });
  const trace = new DiagnosticStore().start({});
  trace.fail(group);
  expect(trace.summary()?.exceptions?.map((entry) => entry.message)).toEqual([
    "[redacted]",
    "Invalid passage count",
    "Database is locked",
  ]);
});

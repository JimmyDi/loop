import { expect, test, vi } from "vitest";

import { verifyDiagnosticExport } from "./diagnostic-export";

const traceId = "00000000-0000-4000-8000-000000000001";
const created = Date.now() - 5000;
const row = {
  traceId,
  created,
  module: "knowledge",
  result: "failed",
  stage: "validation",
  code: "unknown",
  causes: [],
  client: "desktop",
  type: "pdf",
  bytes: 42,
  environment: {
    version: "1.0.0",
    node: "24.0.0",
    system: "darwin",
    release: "24.0",
    arch: "arm64",
    memoryMiB: 4096,
  },
  updated: created,
  encrypted: false,
  models: "unknown",
  ocr: "unknown",
  backend: "unknown",
  elapsedMs: 0,
  stages: { validation: { status: "failed", elapsedMs: 0, started: created } },
};
const jsonl = JSON.stringify(row) + "\n";
const local = "http://127.0.0.1:12345/";
const verify = (
  format: string,
  text: string,
  rows: unknown[] = [{ ...row, traceId: traceId.replace(/1$/, "2") }, row],
) => verifyDiagnosticExport(local, "synthetic", { format, text }, async () => Response.json(rows));

test("only accepts exact JSON Lines from current local records", async () => {
  expect(await verify("jsonl", jsonl)).toBe(true);
  for (const format of ["json", "txt", "csv"]) expect(await verify(format, jsonl)).toBe(false);
  for (const text of [
    "",
    "[]\n",
    "{}\n",
    jsonl.trim(),
    jsonl + "\n",
    jsonl + jsonl,
    JSON.stringify([row]) + "\n",
    JSON.stringify(row, null, 2) + "\n",
    JSON.stringify({ ...row, path: "extra" }) + "\n",
  ])
    expect(await verify("jsonl", text)).toBe(false);
  expect(await verify("jsonl", jsonl, [])).toBe(false);
  expect(await verify("jsonl", jsonl, [{ ...row, bytes: 43 }])).toBe(false);
  const stale = { ...row, created: created - 168 * 3600000 };
  expect(await verify("jsonl", JSON.stringify(stale) + "\n", [stale])).toBe(false);
});

test("preserves server order and exact separators for multiple selected records", async () => {
  const second = { ...row, traceId: traceId.replace(/1$/, "2") };
  const rows = [row, second];
  const next = JSON.stringify(second) + "\n";
  expect(await verify("jsonl", jsonl + next, rows)).toBe(true);
  expect(await verify("jsonl", next + jsonl, rows)).toBe(false);
  expect(await verify("jsonl", jsonl + "\n" + next, rows)).toBe(false);
});

test("verifies every line of an export above 1 MiB", async () => {
  const rows = Array.from({ length: 2200 }, () => ({ ...row, traceId: crypto.randomUUID() }));
  const text = rows.map((item) => JSON.stringify(item) + "\n").join("");
  expect(Buffer.byteLength(text)).toBeGreaterThan(1024 * 1024);
  expect(await verify("jsonl", text, rows)).toBe(true);
  expect(await verify("jsonl", text, rows.slice(1))).toBe(false);
});

test("rejects other origins, malformed UTF-8 text and extra fields before reading and fails closed", async () => {
  const read = vi.fn(async () => {
    throw new Error("synthetic failure");
  });
  const preview = { format: "jsonl", text: jsonl };
  for (const value of [
    { ...preview, path: "extra" },
    { ...preview, url: "extra" },
    { ...preview, text: "界".repeat(350000) + "\n" },
  ])
    expect(await verifyDiagnosticExport(local, "synthetic", value, read)).toBe(false);
  expect(await verifyDiagnosticExport("https://example.invalid/", "synthetic", preview, read)).toBe(
    false,
  );
  expect(read).not.toHaveBeenCalled();
  expect(await verifyDiagnosticExport(local, "synthetic", preview, read)).toBe(false);
  expect(read).toHaveBeenCalledWith(
    local + "api/diagnostics",
    expect.objectContaining({ redirect: "error", headers: { "x-loop-desktop": "synthetic" } }),
  );
});

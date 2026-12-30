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
const json = JSON.stringify([row], null, 2);
const date = new Date(created).toISOString();
const txt = [
  "Trace ID  " + traceId,
  "Created  " + date,
  "Module  knowledge",
  "Result  failed",
  "Stage  validation",
  "Code  unknown",
  "Causes  —",
  "Client  desktop",
  "File type  pdf",
  "Loop  1.0.0",
  "Node  24.0.0",
  "System  darwin 24.0 arm64",
  "Memory (MiB)  4096",
  "Updated  " + date,
  "Bytes  42",
  "Encrypted  false",
  "Models  unknown",
  "OCR  unknown",
  "Backend  unknown",
  "Elapsed (ms)  0",
  "validation  failed  0 ms  " + date,
].join("\n");
const local = "http://127.0.0.1:12345/";
const verify = (
  format: string,
  text: string,
  rows: unknown[] = [{ ...row, traceId: traceId.replace(/1$/, "2") }, row],
) => verifyDiagnosticExport(local, "synthetic", { format, text }, async () => Response.json(rows));

test("only accepts exact selected previews from current local records", async () => {
  expect(await verify("json", json)).toBe(true);
  expect(await verify("txt", txt)).toBe(true);
  for (const [format, text] of [
    ["json", txt],
    ["txt", json],
    ["csv", json],
    ["json", "[]"],
    ["txt", ""],
    ["json", json + " "],
    ["txt", txt + "\n"],
    ["txt", txt + "\n\n" + txt],
    ["json", JSON.stringify([{ ...row, path: "extra" }], null, 2)],
  ])
    expect(await verify(format, text)).toBe(false);
  expect(await verify("txt", txt, [])).toBe(false);
  expect(await verify("json", json, [{ ...row, bytes: 43 }])).toBe(false);
  const stale = { ...row, created: created - 168 * 3600000 };
  expect(await verify("json", JSON.stringify([stale], null, 2), [stale])).toBe(false);
});

test("preserves server order and exact separators for multiple selected records", async () => {
  const second = { ...row, traceId: traceId.replace(/1$/, "2") };
  const rows = [row, second];
  const next = txt.replace(traceId, second.traceId);
  expect(await verify("txt", txt + "\n\n" + next, rows)).toBe(true);
  expect(await verify("txt", next + "\n\n" + txt, rows)).toBe(false);
  expect(await verify("json", JSON.stringify(rows, null, 2), rows)).toBe(true);
  expect(await verify("json", JSON.stringify([second, row], null, 2), rows)).toBe(false);
});

test("rejects other origins, oversized UTF-8 and extra fields before reading and fails closed", async () => {
  const read = vi.fn(async () => {
    throw new Error("synthetic failure");
  });
  const preview = { format: "json", text: json };
  for (const value of [
    { ...preview, path: "extra" },
    { ...preview, url: "extra" },
    { ...preview, text: "界".repeat(350000) },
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

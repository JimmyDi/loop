import { expect, test } from "vitest";
import { type Diagnostic, plain, report } from "./diagnostics";

test("copies diagnostic evidence and exports just the structured fields in server order", () => {
  const parentTraceId = crypto.randomUUID();
  const row = {
    traceId: crypto.randomUUID(),
    parentTraceId,
    module: "voice",
    client: "web",
    created: 1,
    result: "failed",
    stage: "download",
    type: "unknown",
    exceptions: [
      {
        name: "Error",
        code: "ENOSPC",
        message: "No space left on device",
        stack: ["download.ts:20:4"],
      },
    ],
    resources: { rssMiB: 32, freeMemoryMiB: 512, diskFreeMiB: 10, diskSampledAt: 1 },
    transfer: {
      component: "asr",
      received: 10,
      total: 20,
      retries: 1,
      bytesPerSecond: 5,
      stalledMs: 300,
      timeline: [
        {
          kind: "headers",
          at: 2,
          received: 10,
          dnsMs: 7,
          connectMs: 8,
          tlsMs: 9,
          responseMs: 10,
          status: 503,
        },
      ],
    },
  } as const;
  const decorated = {
    ...row,
    revision: "private-marker",
    resources: { ...row.resources, extra: "private-marker" },
    exceptions: [{ ...row.exceptions[0], extra: "private-marker" }],
    transfer: {
      ...row.transfer,
      timeline: [{ ...row.transfer.timeline[0], url: "private-marker" }],
    },
  } as unknown as Diagnostic;
  expect(JSON.stringify(report(decorated))).toBe(JSON.stringify(row));
  const text = plain(decorated);
  for (const value of [
    parentTraceId,
    "download.ts:20:4",
    "No space left on device",
    "RSS",
    "Disk",
    "DNS",
    "TLS",
    "503",
    "300",
  ])
    expect(text).toContain(value);
  expect(text).not.toContain("private-marker");
});

test("exposes PDF failure step and timings in the report", () => {
  const row = {
    traceId: crypto.randomUUID(),
    created: 1,
    module: "knowledge",
    result: "failed",
    stage: "ocr",
    type: "pdf",
    client: "web",
    pdfStep: "recognize",
    pdfTimings: { render: 3, recognize: 22 },
  } as const;
  expect(report(row)).toEqual(row);
  expect(plain(row)).toContain("recognize");
  expect(plain(row)).toContain("22 ms");
});

import { expect, test } from "vitest";
import { projectResources, projectTransfer } from "./details";

test("rejects invalid timestamps before reports reach the renderer", () => {
  const at = Number.MAX_SAFE_INTEGER;
  expect(
    projectResources({ rssMiB: 1, heapUsedMiB: 1, freeMemoryMiB: 1, diskSampledAt: at })
      .diskSampledAt,
  ).toBeUndefined();
  const transfer = projectTransfer({
    component: "asr",
    received: 0,
    total: 1,
    retries: 0,
    timeline: [{ at, kind: "error", received: 0 }],
  });
  expect(transfer.timeline).toEqual([]);
});

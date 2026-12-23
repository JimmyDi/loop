import { expect, test, vi } from "vitest";

import { checkDelivery } from "./browser-submission";

test("one transient receipt does not confirm delivery after a target switch", async () => {
  const observe = vi.fn().mockResolvedValueOnce("delivered").mockResolvedValueOnce("target");
  expect(await checkDelivery(observe, new AbortController().signal, new Map())).toBe(false);
  expect(observe).toHaveBeenCalledTimes(2);
});

test("a verification barrier stops observation immediately", async () => {
  const observe = vi.fn().mockRejectedValue(new Error("pause"));
  await expect(
    checkDelivery(observe, new AbortController().signal, new Map([["pause", "verify"]])),
  ).rejects.toThrow("pause");
  expect(observe).toHaveBeenCalledOnce();
});

import { expect, test } from "vitest";

import { releaseDownloads, retryDelay } from "./download-policy";

test("the retry schedule determines both the delay and the number of retries", () => {
  const policy = { ...releaseDownloads, retryDelaysMs: [0, 25, 75], maxRetryDelayMs: 100 };
  expect(retryDelay(policy, 0, 0)).toBe(0);
  expect(retryDelay(policy, 1, 5)).toBe(25);
  expect(retryDelay(policy, 2, 90)).toBe(90);
  expect(retryDelay(policy, 2, 5000)).toBe(100);
  expect(retryDelay(policy, 3, 5)).toBeUndefined();
  expect(retryDelay(releaseDownloads, 0, 999_000)).toBe(60_000);
  expect(retryDelay(releaseDownloads, 2, 0)).toBeUndefined();
});

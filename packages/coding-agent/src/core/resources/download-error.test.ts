import { expect, test } from "vitest";

import { httpDownloadError, ResourceDownloadError, resourceErrorCode } from "./download-error";

test("exposes only stable resource codes, including actual filesystem capacity errors", () => {
  expect(resourceErrorCode(Object.assign(new Error("write failed"), { code: "ENOSPC" }))).toBe(
    "disk_space",
  );
  expect(resourceErrorCode(new ResourceDownloadError("download_timeout"))).toBe("download_timeout");
  expect(resourceErrorCode(new TypeError("unexpected local error"))).toBeUndefined();
});

test.each([
  [429, "5", true, 5000],
  [503, "999", true, 999_000],
  [408, "invalid", true, 0],
  [403, "0", false, 0],
] as const)(
  "classifies HTTP %i and parses the server retry hint",
  (status, value, retryable, retryAfterMs) => {
    const error = httpDownloadError(
      new Response(null, { status, headers: { "retry-after": value } }),
    );
    expect(error).toMatchObject({ status, retryable, retryAfterMs });
  },
);

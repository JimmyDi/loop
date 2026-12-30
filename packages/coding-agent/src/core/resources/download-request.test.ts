import { afterEach, expect, test, vi } from "vitest";

import { downloadDefaults, releaseDownloads } from "./download-policy";
import { fetchResource } from "./download-request";

const policy = {
  ...downloadDefaults,
  redirectsByOrigin: {
    "https://origin.example.test": ["https://cdn.example.test"],
    "https://cdn.example.test": ["https://other.example.test"],
  },
};

const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

afterEach(() => vi.unstubAllGlobals());

test("the original source controls the entire redirect chain", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(redirect("/second"))
    .mockResolvedValueOnce(redirect("https://cdn.example.test/data"))
    .mockResolvedValueOnce(redirect("https://other.example.test/data"));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    fetchResource("https://origin.example.test/data", new AbortController().signal, policy),
  ).rejects.toThrow("download_source_rejected");
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
    "https://origin.example.test/data",
    "https://origin.example.test/second",
    "https://cdn.example.test/data",
  ]);
});

test("a release CDN can serve redirects but cannot initiate a download", async () => {
  const cdn = "https://release-assets.githubusercontent.com/file";
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(redirect(cdn))
    .mockResolvedValueOnce(new Response("data"));
  vi.stubGlobal("fetch", fetcher);
  const signal = new AbortController().signal;
  await expect(fetchResource(cdn, signal, releaseDownloads)).rejects.toThrow(
    "download_source_rejected",
  );
  const response = await fetchResource(
    "https://github.com/loop-test/resources/file",
    signal,
    releaseDownloads,
  );
  expect(await response.text()).toBe("data");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test.each([
  "http://origin.example.test/data",
  "https://example@origin.example.test/data",
  "invalid",
])("the caller cannot relax URL checks with its origin settings (%s)", async (url) => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const unsafe = {
    ...policy,
    redirectsByOrigin: { "http://origin.example.test": [], ...policy.redirectsByOrigin },
  };
  await expect(fetchResource(url, new AbortController().signal, unsafe)).rejects.toThrow(
    "download_source_rejected",
  );
  expect(fetcher).not.toHaveBeenCalled();
});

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

test("reports per-request DNS, connect, TLS and header timings without URLs", async () => {
  const { channel } = await import("node:diagnostics_channel");
  const { EventEmitter } = await import("node:events");
  const { transferEvents } = await import("./download-timing");
  const socket = new EventEmitter();
  const events: unknown[] = [];
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async () => {
    channel("net.client.socket").publish({ socket });
    vi.advanceTimersByTime(5);
    socket.emit("lookup");
    vi.advanceTimersByTime(7);
    socket.emit("connect");
    vi.advanceTimersByTime(13);
    socket.emit("secureConnect");
    vi.advanceTimersByTime(11);
    return new Response("text");
  });
  try {
    await transferEvents.run(
      (event) => events.push(event),
      () =>
        fetchResource(
          "https://origin.example.test/private-marker",
          new AbortController().signal,
          policy,
        ),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "headers",
        status: 200,
        dnsMs: 5,
        connectMs: 7,
        tlsMs: 13,
        responseMs: 11,
        elapsedMs: 36,
      }),
    );
    expect(JSON.stringify(events)).not.toContain("private-marker");
    expect(socket.listenerCount("connect")).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("separates concurrent request timings and retains failure phase without socket metadata", async () => {
  const { transferEvents } = await import("./download-timing");
  const { channel } = await import("node:diagnostics_channel");
  const { EventEmitter } = await import("node:events");
  const socket = new EventEmitter();
  const done = Promise.withResolvers<Response>();
  const failed: unknown[] = [];
  const reused: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockImplementationOnce(() => {
        channel("net.client.socket").publish({ socket });
        socket.emit("lookup");
        socket.emit("connect");
        return done.promise;
      })
      .mockResolvedValue(new Response("ok")),
  );
  const request = () =>
    fetchResource(
      "https://origin.example.test/private-marker",
      new AbortController().signal,
      policy,
    );
  const first = transferEvents.run((event) => failed.push(event), request);
  await transferEvents.run((event) => reused.push(event), request);
  done.reject(
    new TypeError("fetch failed", {
      cause: Object.assign(new Error("private-marker"), { code: "CERT_HAS_EXPIRED" }),
    }),
  );
  await expect(first).rejects.toThrow("download_failed");
  expect(failed).toContainEqual(
    expect.objectContaining({ kind: "error", phase: "tls", elapsedMs: expect.any(Number) }),
  );
  expect(failed).toContainEqual(expect.objectContaining({ reason: "CERT_HAS_EXPIRED" }));
  expect(reused).toContainEqual(expect.objectContaining({ kind: "headers", status: 200 }));
  expect(JSON.stringify(reused)).not.toMatch(/tlsMs|dnsMs|private-marker|CERT_HAS_EXPIRED/);
  expect(socket.listenerCount("secureConnect")).toBe(0);
});

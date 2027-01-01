import { afterEach, expect, it, vi } from "vitest";

import { beginPage, consent, optIn, siteAction } from "./analytics";

const origin = "https://metrics.example.org";
const enable = () => {
  vi.stubEnv("VITE_ANALYTICS_ORIGIN", origin);
  vi.stubEnv("VITE_ANALYTICS_SITE_KEY", "test-widget");
};
const token = "1234567890." + "b".repeat(64);
afterEach(() => {
  optIn(false);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("only requests an anti-abuse proof after opting in and drops data on withdrawal", async () => {
  enable();
  const proof = vi.fn(() => () => {});
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  const stop = beginPage("", "en", proof);
  expect(consent()).toBe(false);
  siteAction("repository");
  expect(proof).not.toHaveBeenCalled();
  optIn(true);
  expect(proof).toHaveBeenCalledOnce();
  optIn(false);
  stop();
  expect(send).not.toHaveBeenCalled();
});

it("sends a single scoped summary without URLs or identifiers on navigation", async () => {
  enable();
  optIn(true);
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ token, expires_in: 60 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  const stop = beginPage("", "en", (_key, accept) => {
    accept("test-challenge");
    return () => {};
  });
  siteAction("menu");
  siteAction("repository");
  siteAction("copied");
  siteAction("win_x64", "installer");
  window.dispatchEvent(new Event("pagehide"));
  stop();
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  const [[first, a], [second, b]] = send.mock.calls;
  expect(first).toBe(origin + "/v1/guest/site");
  expect(second).toBe(origin + "/v1/site");
  expect(a?.body).toBe(b?.body);
  expect(new Headers(a?.headers).get("X-Loop-Challenge")).toBe("test-challenge");
  expect(new Headers(b?.headers).get("Authorization")).toBe("Bearer " + token);
  expect(new Headers(b?.headers).has("X-Loop-Challenge")).toBe(false);
  expect(a).toMatchObject({
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    keepalive: true,
  });
  expect(JSON.parse(String(a?.body))).toEqual({
    schema: 1,
    batch_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    event: "site.page_summary",
    page: "home",
    language: "en",
    menu_opened: true,
    target: "win_x64",
    destination: "installer",
    copy: "copied",
    repository_opened: true,
  });
});

it("drops an in-flight grant after opt-out and only sends a route category", async () => {
  enable();
  optIn(true);
  const send = vi.fn<typeof fetch>().mockImplementation(async () => {
    optIn(false);
    return Response.json({ token, expires_in: 60 });
  });
  vi.stubGlobal("fetch", send);
  const stop = beginPage("blog/a-private-title/", "zh", (_key, accept) => {
    accept("test-challenge");
    return () => {};
  });
  stop();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(send).toHaveBeenCalledTimes(1);
  const body = String(send.mock.calls[0][1]?.body);
  expect(JSON.parse(body).page).toBe("article");
  expect(body).not.toContain("private-title");
});

it("flushes one bounded summary while the page is still active", async () => {
  vi.useFakeTimers();
  enable();
  optIn(true);
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", send);
  const stop = beginPage("docs/one/", "en", (_key, accept) => {
    accept("proof");
    return () => {};
  });
  try {
    await vi.advanceTimersByTimeAsync(30000);
    expect(send).toHaveBeenCalledTimes(1);
    stop();
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

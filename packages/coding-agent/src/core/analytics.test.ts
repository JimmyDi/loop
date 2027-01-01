import { afterEach, expect, test, vi } from "vitest";

import { reportRun, reportProviderSave } from "./analytics";

const origin = "https://metrics.example.org";
const token = "1234567890." + "a".repeat(64);
const enable = () => {
  vi.stubEnv("LOOP_ANALYTICS_ORIGIN", origin);
  vi.stubEnv("LOOP_ANALYTICS", "1");
  vi.stubEnv("DO_NOT_TRACK", undefined);
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("requires explicit analytics opt-in and a secure origin", async () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  enable();
  vi.stubEnv("LOOP_ANALYTICS", undefined);
  await reportRun("cli", "success", 1);
  enable();
  vi.stubEnv("DO_NOT_TRACK", "1");
  await reportRun("cli", "success", 1);
  enable();
  for (const value of [
    "http://metrics.example.org",
    origin + "/unexpected",
    origin + "?data=1",
    undefined,
  ]) {
    vi.stubEnv("LOOP_ANALYTICS_ORIGIN", value);
    await reportRun("web", "success", 1);
  }
  expect(send).not.toHaveBeenCalled();
});

test.each([
  [0, "lt_5s"],
  [5000, "5_30s"],
  [30000, "30_120s"],
  [120000, "gte_120s"],
] as const)("reports only the allowed run fields at %i ms", async (ms, duration) => {
  enable();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ token, expires_in: 60 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  await reportRun("cli", "cancelled", ms);
  expect(send).toHaveBeenCalledTimes(2);
  const [[grant, first], [submit, second]] = send.mock.calls;
  expect(grant).toBe(origin + "/v1/guest/app");
  expect(submit).toBe(origin + "/v1/app");
  expect(first?.body).toBe(second?.body);
  expect(JSON.parse(String(first?.body))).toEqual({
    schema: 1,
    batch_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    release: expect.stringMatching(/^[0-9]+[.][0-9]+$/),
    surface: "cli",
    counts: [{ event: "app.run_finished", result: "cancelled", duration, count: 1 }],
  });
  expect(new Headers(first?.headers).has("Authorization")).toBe(false);
  expect(new Headers(second?.headers).get("Authorization")).toBe("Bearer " + token);
  expect(second).toMatchObject({ credentials: "omit", redirect: "error" });
});

test("drops rejected grants, stops after withdrawal and contains network failures", async () => {
  enable();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ token: "invalid" }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockImplementationOnce(async () => {
      vi.stubEnv("LOOP_ANALYTICS", "0");
      return Response.json({ token, expires_in: 60 });
    });
  vi.stubGlobal("fetch", send);
  for (let i = 0; i < 4; i++) await reportProviderSave("web", "edit", "invalid");
  expect(send).toHaveBeenCalledTimes(4);
  expect(JSON.parse(String(send.mock.calls[0]![1]?.body)).counts).toEqual([
    { event: "app.provider_save", action: "edit", result: "invalid", count: 1 },
  ]);
});

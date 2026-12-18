import { afterEach, expect, test, vi } from "vitest";

import { SandboxEchoClient } from "./sandbox-client";

const client = new SandboxEchoClient({ baseUrl: "https://example.test", token: "" });

afterEach(() => {
  vi.unstubAllGlobals();
});

test.each([429, 503])(
  "allocation failure %i never selects an unrelated computer",
  async (status) => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ detail: "allocation failed" }, { status }));
    vi.stubGlobal("fetch", request);
    await expect(client.ensureDesktopComputer("fixture")).rejects.toMatchObject({
      status,
      message: "allocation failed",
    });
    expect(request).toHaveBeenCalledTimes(1);
  },
);

test("transient allocation retry reuses the same scope", async () => {
  const request = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }))
    .mockResolvedValueOnce(Response.json({ sandbox_id: "fixture", state: "running" }));
  vi.stubGlobal("fetch", request);
  expect(await client.ensureDesktopComputer("fixture")).toMatchObject({ sandbox_id: "fixture" });
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
});

test("operation failures retain stage and code without replaying or printing the cause", async () => {
  const request = vi
    .fn()
    .mockRejectedValue(
      new TypeError("fetch failed", { cause: { code: "ECONNRESET", detail: "private" } }),
    );
  vi.stubGlobal("fetch", request);
  await expect(
    client.operation("browser", "fixture", 1, "chat", "execution", "lease", { action: "open" }),
  ).rejects.toMatchObject({ message: "Loop Sandbox operation request failed (ECONNRESET)" });
  expect(request).toHaveBeenCalledTimes(1);
});

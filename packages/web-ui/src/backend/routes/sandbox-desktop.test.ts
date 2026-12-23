import { expect, test, vi } from "vitest";

import type { BrowserHost, SandboxDesktopHost } from "../browser-host";
import { sandboxDesktopRoutes } from "./sandbox-desktop";

const makeHost = (desktop?: SandboxDesktopHost): BrowserHost => ({
  select: vi.fn(),
  taskStarted: vi.fn(),
  taskSettled: vi.fn(),
  snapshot: vi.fn(() => ({
    settings: { mode: "sandbox" as const, autoSwitch: true },
    sessions: [],
  })),
  configure: vi.fn(),
  closeSession: vi.fn(),
  control: vi.fn(),
  sandboxDesktop: desktop,
  shutdown: vi.fn(),
});

test("sandboxDesktopRoutes serves status, takeover, release, viewer, and proxied assets", async () => {
  const desktop: SandboxDesktopHost = {
    resize: vi.fn(async () => "applied" as const),
    status: vi.fn(async (sessionId) => ({
      sessionId,
      sandboxId: "sb-1",
      state: "running" as const,
      controller: "none" as const,
    })),
    takeControl: vi.fn(async (sessionId) => ({
      sessionId,
      sandboxId: "sb-1",
      state: "running" as const,
      controller: "human" as const,
    })),
    releaseControl: vi.fn(async (sessionId) => ({
      sessionId,
      sandboxId: "sb-1",
      state: "running" as const,
      controller: "none" as const,
    })),
    proxyAsset: vi.fn(async () => ({
      status: 200,
      contentType: "application/javascript",
      body: new Uint8Array(Buffer.from("export default class RFB {}")),
    })),
    openStream: vi.fn(),
  };
  const route = sandboxDesktopRoutes(makeHost(desktop));

  const statusRes = await route(
    new Request("http://127.0.0.1/api/sandbox-desktop/chat-1/status"),
    new URL("http://127.0.0.1/api/sandbox-desktop/chat-1/status"),
  );
  expect(await statusRes?.json()).toMatchObject({ sandboxId: "sb-1", controller: "none" });

  const resize = (width: number, height: number, theme?: string) => {
    const url = new URL("http://127.0.0.1/api/sandbox-desktop/chat-1/resize");
    return route(
      new Request(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ width, height, theme }),
      }),
      url,
    );
  };
  for (const [w, h] of [
    [10, 800],
    [1280, 2300],
    [800, 620.1],
  ] as const)
    await expect(resize(w, h)).rejects.toMatchObject({ status: 400 });
  await expect(resize(960, 1280, "invalid")).rejects.toMatchObject({ status: 400 });
  expect(desktop.resize).not.toHaveBeenCalled();
  expect(await (await resize(960, 1280, "dark"))?.json()).toEqual({ status: "applied" });
  expect(desktop.resize).toHaveBeenCalledWith("chat-1", 960, 1280, "dark");
  const takeRes = await route(
    new Request("http://127.0.0.1/api/sandbox-desktop/chat-1/takeover", { method: "POST" }),
    new URL("http://127.0.0.1/api/sandbox-desktop/chat-1/takeover"),
  );
  expect(await takeRes?.json()).toMatchObject({ controller: "human" });

  const relRes = await route(
    new Request("http://127.0.0.1/api/sandbox-desktop/chat-1/release", { method: "POST" }),
    new URL("http://127.0.0.1/api/sandbox-desktop/chat-1/release"),
  );
  expect(await relRes?.json()).toMatchObject({ controller: "none" });

  const viewerRes = await route(
    new Request("http://127.0.0.1/api/sandbox-desktop/chat-1/viewer?mode=watch"),
    new URL("http://127.0.0.1/api/sandbox-desktop/chat-1/viewer?mode=watch"),
  );
  const html = await viewerRes?.text();
  expect(viewerRes?.status).toBe(200);
  expect(html).toContain("rfb.viewOnly = mode === 'watch'");
  expect(html).toContain("./assets/core/rfb.js");
  expect(html).toContain("if (mode === 'watch') { rfb.qualityLevel");
  expect(viewerRes?.headers.get("Cache-Control")).toBe("no-store");

  const assetRes = await route(
    new Request("http://127.0.0.1/api/sandbox-desktop/chat-1/assets/core/rfb.js"),
    new URL("http://127.0.0.1/api/sandbox-desktop/chat-1/assets/core/rfb.js"),
  );
  expect(assetRes?.status).toBe(200);
  expect(assetRes?.headers.get("Cache-Control")).toBe("private, max-age=300");
  expect(await assetRes?.text()).toContain("class RFB");
});

test("sandboxDesktopRoutes rejects unavailable desktop host and non-running viewer", async () => {
  const noDesktop = sandboxDesktopRoutes(makeHost(undefined));
  await expect(
    noDesktop(
      new Request("http://127.0.0.1/api/sandbox-desktop/chat-1/status"),
      new URL("http://127.0.0.1/api/sandbox-desktop/chat-1/status"),
    ),
  ).rejects.toMatchObject({ status: 404 });

  const stopped = sandboxDesktopRoutes(
    makeHost({
      status: vi.fn(async () => ({
        sessionId: "chat-1",
        sandboxId: "sb-1",
        state: "stopped" as const,
        controller: "none" as const,
      })),
      takeControl: vi.fn(),
      releaseControl: vi.fn(),
      proxyAsset: vi.fn(),
      openStream: vi.fn(),
    }),
  );
  await expect(
    stopped(
      new Request("http://127.0.0.1/api/sandbox-desktop/chat-1/viewer"),
      new URL("http://127.0.0.1/api/sandbox-desktop/chat-1/viewer"),
    ),
  ).rejects.toMatchObject({ status: 409 });
});

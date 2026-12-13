import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { BrowserTransport } from "@loop/web-ui";
import { EventEmitter } from "node:events";
import type { Browser } from "playwright-core";
import { afterEach, expect, test, vi } from "vitest";

import { browserProfileFile, readBrowserFile } from "./browser-storage";
import { createHeadlessBrowser as createBrowserHost } from "./headless-browser";

const createHeadlessBrowser = ({
  launch,
  ...options
}: Omit<Parameters<typeof createBrowserHost>[0], "launch"> & { launch: () => Promise<Browser> }) =>
  createBrowserHost({
    ...options,
    launch: async () => {
      const browser = await launch();
      return { browser, close: () => browser.close() };
    },
  });

const directories: string[] = [];
const directory = async () => {
  const path = await mkdtemp(join(tmpdir(), "loop-browser-"));
  directories.push(path);
  return path;
};

const scripts = resolve(import.meta.dirname, "../src-tauri/src");
const signal = new AbortController().signal;
const open = { sessionId: "chat-a", operation: "open", url: "https://example.test/" } as const;

const simulateBrowser = () => {
  const instance = Object.assign(new EventEmitter(), {
    isConnected: () => true,
    close: vi.fn(async () => {}),
    newContext: vi.fn(async () => {
      return {
        route: async () => {},
        newPage: async () => {
          let address = "about:blank";
          const page = new EventEmitter();
          return Object.assign(page, {
            url: () => address,
            goto: async (url: string) => {
              if (url.endsWith("/unavailable")) throw new Error("Navigation failed");
              address = url;
            },
            close: async () => {
              page.emit("close");
            },
          });
        },
        storageState: async () => ({ cookies: [], origins: [] }),
        browser: () => instance,
        close: async () => {},
      };
    }),
  });
  return { instance, launch: vi.fn(async () => instance as unknown as Browser) };
};

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

test("switches at the next browser action after lock and keeps task mode fixed", async () => {
  const data = await directory();
  const { launch } = simulateBrowser();
  let locked = false;
  const desktop: BrowserTransport = async () => ({
    address: open.url,
    ...(locked && { reason: "locked" }),
  });
  const host = await createHeadlessBrowser({ data, scripts, desktop, launch });
  try {
    host.taskStarted(open.sessionId, "workspace");
    host.taskStarted(open.sessionId, "workspace", " Open the example page ", 4);
    expect((await host.select(open, signal)).resumeAddress).toBeUndefined();
    locked = true;
    const inspect = { sessionId: open.sessionId, operation: "snapshot" } as const;
    const selected = await host.select(inspect, signal);
    expect(selected.resumeAddress).toBe(open.url);
    expect(launch).not.toHaveBeenCalled();
    await selected.execute(open, signal);
    await expect(host.select({ ...open, requireWebView: true }, signal)).rejects.toThrow(
      "This run already uses Chromium",
    );
    locked = false;
    expect((await host.select(inspect, signal)).resumeAddress).toBeUndefined();
    expect(host.snapshot().sessions[0]).toMatchObject({
      reason: "locked",
      status: "running",
      tabs: 1,
      workspaceId: "workspace",
      prompt: "Open the example page",
      promptMessageIndex: 4,
    });
    await host.configure({ mode: "webview", autoSwitch: false });
    await expect(
      (await host.select(inspect, signal)).execute({ ...inspect, operation: "inspect" }, signal),
    ).resolves.toMatchObject({ address: open.url });
    host.taskSettled(open.sessionId);
    locked = true;
    host.taskStarted(open.sessionId, "workspace", "A later task using WebView");
    expect((await host.select(inspect, signal)).resumeAddress).toBeUndefined();
    expect(host.snapshot().sessions[0]?.prompt).toBe("Open the example page");
    expect(launch).toHaveBeenCalledTimes(1);
  } finally {
    await host.shutdown();
  }
});

test("pins an explicit WebView request for the run and never launches Chromium on lock", async () => {
  const data = await directory();
  const { launch } = simulateBrowser();
  let locked = false;
  const desktop = vi.fn<BrowserTransport>(async ({ operation }) => ({
    address: open.url,
    ...(operation === "availability" && locked && { reason: "locked" }),
  }));
  const host = await createHeadlessBrowser({ data, scripts, desktop, launch });
  try {
    await host.configure({ mode: "headless", autoSwitch: true });
    host.taskStarted(open.sessionId, null);
    await (await host.select({ ...open, requireWebView: true }, signal)).execute(open, signal);
    expect(desktop).toHaveBeenLastCalledWith(open, signal);
    locked = true;
    await expect(host.select(open, signal)).rejects.toThrow(
      "Built-in browser unavailable (locked)",
    );
    expect(launch).not.toHaveBeenCalled();

    host.taskSettled(open.sessionId);
    host.taskStarted(open.sessionId, null);
    await (await host.select(open, signal)).execute(open, signal);
    expect(launch).toHaveBeenCalledOnce();
  } finally {
    await host.shutdown();
  }
});

test("closes each idle session after five minutes, then shuts down shared Chromium and can clear saved logins", async () => {
  const data = await directory();
  const { instance, launch } = simulateBrowser();
  const host = await createHeadlessBrowser({ data, scripts, desktop: async () => ({}), launch });
  await host.configure({ mode: "headless", autoSwitch: true });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const next = { ...open, sessionId: "chat-b" };
  try {
    host.taskStarted(open.sessionId, null);
    host.taskStarted(next.sessionId, null);
    await (await host.select(open, signal)).execute(open, signal);
    await (await host.select(next, signal)).execute(next, signal);
    host.taskSettled(open.sessionId);
    expect(host.snapshot().sessions.map(({ status }) => status)).toEqual(["idle", "running"]);
    await vi.advanceTimersByTimeAsync(300_000);
    await vi.waitFor(() => expect(host.snapshot().sessions).toHaveLength(1));
    expect(instance.close).not.toHaveBeenCalled();
    expect(await readBrowserFile(browserProfileFile(data, open.sessionId))).toEqual({
      cookies: [],
      origins: [],
    });
    await host.closeSession(next.sessionId, true);
    await expect(host.select(next, signal)).rejects.toThrow("session closed");
    expect(await readBrowserFile(browserProfileFile(data, next.sessionId))).toBeUndefined();
    expect(host.snapshot().sessions).toEqual([]);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(instance.close).toHaveBeenCalledTimes(1);
  } finally {
    await host.shutdown();
  }
});

test("does not send an unconfirmed WebView action to Chromium after lock", async () => {
  const data = await directory();
  const { launch } = simulateBrowser();
  let locked = false;
  const desktop: BrowserTransport = async (request) => {
    if (request.operation === "availability")
      return { address: open.url, ...(locked && { reason: "locked" }) };
    throw new Error("Browser operation timed out");
  };
  const host = await createHeadlessBrowser({ data, scripts, desktop, launch });
  try {
    const click = { sessionId: open.sessionId, operation: "click" } as const;
    const selected = await host.select(click, signal);
    await expect(selected.execute(click, signal)).rejects.toThrow("timed out");
    locked = true;
    await expect(host.select(click, signal)).rejects.toThrow("may have taken effect");
    expect(launch).not.toHaveBeenCalled();
  } finally {
    await host.shutdown();
  }
});

test("under memory pressure, closes the oldest idle context and preserves its login data", async () => {
  const data = await directory();
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
  const { instance, launch } = simulateBrowser();
  const pressured = vi.fn(async () => false).mockResolvedValueOnce(true);
  const host = await createHeadlessBrowser({
    data,
    scripts,
    desktop: async () => ({}),
    launch,
    pressured,
  });
  try {
    await host.configure({ mode: "headless", autoSwitch: true });
    for (const sessionId of ["older", "newer", "running"]) {
      host.taskStarted(sessionId, null);
      const request = { ...open, sessionId };
      await (await host.select(request, signal)).execute(request, signal);
      if (sessionId !== "running") host.taskSettled(sessionId);
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(host.snapshot().sessions[0]?.closesAt).toBe(Date.now() + 300_000 - 3);
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() =>
      expect(host.snapshot().sessions.map(({ id }) => id)).toEqual(["newer", "running"]),
    );
    expect(await readBrowserFile(browserProfileFile(data, "older"))).toEqual({
      cookies: [],
      origins: [],
    });
    expect(instance.close).not.toHaveBeenCalled();
  } finally {
    await host.shutdown();
  }
});

test("removes failed new blank tabs and keeps the previous page selected", async () => {
  const { launch, instance } = simulateBrowser();
  const host = await createHeadlessBrowser({
    data: await directory(),
    scripts,
    desktop: async () => ({}),
    launch,
  });
  const fail = { ...open, url: "https://example.test/unavailable", newTab: true };
  try {
    await host.configure({ mode: "headless", autoSwitch: true });
    await expect((await host.select(fail, signal)).execute(fail, signal)).rejects.toThrow(
      "Navigation failed",
    );
    expect(host.snapshot().sessions).toEqual([]);
    expect(instance.close).toHaveBeenCalledOnce();
    const transport = (await host.select(open, signal)).execute;
    await transport(open, signal);
    await expect(transport(fail, signal)).rejects.toThrow("Navigation failed");
    expect(host.snapshot().sessions[0]?.tabs).toBe(1);
    await expect(
      transport({ sessionId: open.sessionId, operation: "inspect" }, signal),
    ).resolves.toMatchObject({ address: open.url });
  } finally {
    await host.shutdown();
  }
});

test("clears idle sandbox sessions when switching browser mode away from sandbox", async () => {
  const mockApi = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const url = req.url ?? "/";

    if (req.method === "POST" && url === "/echo/computers") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          sandbox_id: "sb-mode-1",
          state: "running",
          generation: 1,
          desktop: true,
          idle_seconds: 1800,
        }),
      );
      return;
    }
    if (req.method === "PUT" && url === "/echo/computers/sb-mode-1/bindings") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-mode-1/lease") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          lease_id: "agent-lease-1",
          holder: body.holder,
          kind: body.kind,
          expires_at: Date.now() / 1000 + body.seconds,
        }),
      );
      return;
    }
    if (req.method === "DELETE" && url.startsWith("/echo/computers/sb-mode-1/lease/")) {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ released: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-mode-1/operations") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          request_id: body.request_id,
          status: "succeeded",
          result: { active: "tab-1", tabs: [] },
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });

  mockApi.listen(0, "127.0.0.1");
  await once(mockApi, "listening");
  const port = (mockApi.address() as { port: number }).port;

  const { launch } = simulateBrowser();
  const host = await createHeadlessBrowser({
    data: await directory(),
    scripts,
    desktop: async () => ({}),
    launch,
  });
  try {
    await host.configure({
      mode: "sandbox",
      autoSwitch: true,
      sandbox: { url: `http://127.0.0.1:${port}`, token: "synthetic-token" },
    });
    host.taskStarted("chat-sb", "proj-1", "List sandbox tabs", 0);
    const list = { sessionId: "chat-sb", operation: "list" } as const;
    await (await host.select(list, signal)).execute(list, signal);
    host.taskSettled("chat-sb");
    expect(host.snapshot().sessions).toHaveLength(1);

    await host.configure({ mode: "webview", autoSwitch: true });
    expect(host.snapshot().sessions).toEqual([]);
  } finally {
    await host.shutdown();
    mockApi.close();
  }
});

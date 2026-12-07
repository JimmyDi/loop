import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { BrowserTransport } from "@loop/web-ui";
import { EventEmitter, once } from "node:events";
import type { Browser } from "playwright-core";
import { afterEach, expect, test, vi } from "vitest";

import { browserProfileFile, readBrowserFile } from "./browser-storage";
import { createChromiumGuard } from "./chromium-guard";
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

test.runIf(process.env.LOOP_TEST_CHROMIUM === "1")(
  "opens, reads, fills and manually controls a real Chromium page",
  async () => {
    const { createServer } = await import("node:http");
    const server = createServer((request, response) => {
      if (request.url === "/unavailable") {
        response.destroy();
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=UTF-8" });
      response.end(
        '<title>Browser fixture</title><label for="example">Example</label><input id="example"><button onclick="document.title = document.querySelector(\'#example\').value">Apply</button>' +
          '<input type="range" value="0" style="position:fixed;left:40px;top:80px;width:200px;height:20px;margin:0" onchange="document.title = Number(this.value) > 50 ? &quot;Dragged&quot; : &quot;Unchanged&quot;">' +
          '<input type="tel" style="position:fixed;left:40px;top:120px;width:200px;height:30px" onkeyup="if (this.value === &quot;74&quot;) document.title += &quot; and typed&quot;">' +
          '<style>#card{position:absolute;top:1200px;width:160px;height:80px}#card button{visibility:hidden}#card:hover button{visibility:visible}</style><div id="card"><button onclick="document.title = &quot;Cover opened&quot;">Edit cover</button></div>' +
          '<div id="shell" style="position:fixed;left:75vw;top:75vh;width:20vw;height:15vh"></div><script>const button=document.createElement("button");button.textContent="Confirm";button.style="width:100%;height:100%";button.onclick=(e)=>{if(e.isTrusted)document.title="Shadow button activated"};document.querySelector("#shell").attachShadow({mode:"closed"}).append(button)</script>',
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test server address");
    const url = "http://127.0.0.1:" + address.port + "/";
    const guardian = createChromiumGuard(new URL("./chromium-guardian.ts", import.meta.url), {
      execArgv: ["--import", import.meta.resolve("tsx")],
    });
    const host = await createBrowserHost({
      data: await directory(),
      scripts,
      desktop: async () => ({ reason: "locked" }),
      launch: guardian.launch,
    });
    try {
      const request = { ...open, url };
      const selected = await host.select(request, signal);
      await selected.execute(request, signal);
      await expect(
        selected.execute({ ...request, url: url + "unavailable", newTab: true }, signal),
      ).rejects.toThrow();
      expect(host.snapshot().sessions[0]?.tabs).toBe(1);
      const target = (await selected.execute(
        { sessionId: open.sessionId, operation: "inspect" },
        signal,
      )) as Record<string, unknown>;
      const snapshotRequest = {
        sessionId: open.sessionId,
        operation: "snapshot",
        expected: target,
      } as const;
      const snapshot = async () => {
        let result: { title?: string; controls?: { ref: string; name: string }[] } = {};
        await vi.waitFor(async () => {
          result = (await selected.execute(snapshotRequest, signal)) as typeof result;
          expect(result.title).toBeTruthy();
        });
        return result;
      };
      const first = await snapshot();
      expect(first.title).toBe("Browser fixture");
      const capture = await selected.execute(
        { ...snapshotRequest, operation: "screenshot" },
        signal,
      );
      expect(capture).toMatchObject({ data: expect.stringContaining("/9j/") });
      expect(first.controls?.some(({ name }) => name === "Confirm")).toBe(false);
      await selected.execute(
        {
          ...snapshotRequest,
          operation: "clickAt",
          point: { screenshotId: "a".repeat(64), x: 0.85, y: 0.8 },
        },
        signal,
      );
      expect((await snapshot()).title).toBe("Shadow button activated");
      const editSnapshot = await snapshot();
      const field = editSnapshot.controls?.find((control) => control.name === "Example")?.ref;
      expect(field).toBeTruthy();
      const describe = async (reference: string | undefined) =>
        (await selected.execute(
          { sessionId: open.sessionId, operation: "describe", reference, expected: target },
          signal,
        )) as Record<string, unknown>;
      await selected.execute(
        {
          sessionId: open.sessionId,
          operation: "fill",
          reference: field,
          expected: { ...target, ...(await describe(field)) },
          value: "Filled value",
        },
        signal,
      );
      const apply = (await snapshot()).controls?.find(({ name }) => name === "Apply")?.ref;
      await selected.execute(
        {
          sessionId: open.sessionId,
          operation: "click",
          reference: apply,
          expected: { ...target, ...(await describe(apply)) },
        },
        signal,
      );
      expect((await snapshot()).title).toBe("Filled value");
      expect((await snapshot()).controls?.some(({ name }) => name === "Edit cover")).toBe(false);
      const {
        controls: [card],
      } = (await selected.execute(
        { ...snapshotRequest, operation: "find", locator: { selector: "#card" } },
        signal,
      )) as { controls: { ref: string }[] };
      await expect(
        selected.execute(
          {
            ...snapshotRequest,
            operation: "hover",
            reference: card!.ref,
            expected: { ...target, ...(await describe(card!.ref)) },
          },
          signal,
        ),
      ).resolves.toEqual({ performed: "hover" });
      await vi.waitFor(async () => {
        const state = await snapshot();
        expect(state.title).toBe("Filled value");
        expect(state.controls?.some(({ name }) => name === "Edit cover")).toBe(true);
      });
      await selected.execute({ ...snapshotRequest, operation: "scroll", deltaY: -2000 }, signal);
      await selected.execute({ ...request, url: url + "?second", newTab: true }, signal);
      const [firstTab, secondTab] = host.snapshot().sessions[0]?.tabDetails ?? [];
      expect(firstTab?.site).toBe(address.address + ":" + address.port);
      expect(secondTab?.id).toBeTruthy();
      await expect(
        host.control(open.sessionId, { action: "begin", tabId: crypto.randomUUID() }),
      ).rejects.toThrow();
      const { token } = (await host.control(open.sessionId, {
        action: "begin",
        tabId: firstTab!.id,
      })) as {
        token: string;
      };
      expect(host.snapshot().sessions[0]?.status).toBe("takeover");
      expect(selected.signal?.aborted).toBe(true);
      await expect(host.control(open.sessionId, { action: "heartbeat", token })).resolves.toEqual(
        {},
      );
      const firstPreview = await host.control(open.sessionId, { action: "preview", token });
      expect(firstPreview).toMatchObject({ width: 1280, image: expect.any(String) });
      await host.control(open.sessionId, { action: "pointer", token, phase: "down", x: 48, y: 90 });
      await host.control(open.sessionId, {
        action: "pointer",
        token,
        phase: "move",
        x: 180,
        y: 90,
      });
      await host.control(open.sessionId, { action: "pointer", token, phase: "up", x: 190, y: 90 });
      await host.control(open.sessionId, {
        action: "pointer",
        token,
        phase: "down",
        x: 70,
        y: 135,
      });
      await host.control(open.sessionId, { action: "pointer", token, phase: "up", x: 70, y: 135 });
      await host.control(open.sessionId, { action: "key", token, key: "7" });
      await host.control(open.sessionId, { action: "key", token, key: "4" });
      await host.control(open.sessionId, { action: "end", token });
      await selected.execute(
        { operation: "select", sessionId: open.sessionId, tabId: firstTab!.id, expected: { url } },
        signal,
      );
      expect((await snapshot()).title).toBe("Dragged and typed");
      const secondControl = (await host.control(open.sessionId, {
        action: "begin",
        tabId: secondTab!.id,
      })) as { token: string };
      await expect(
        host.control(open.sessionId, { action: "preview", token: secondControl.token }),
      ).resolves.not.toEqual(firstPreview);
      await host.control(open.sessionId, { action: "end", token: secondControl.token });
      expect(host.snapshot().sessions[0]?.status).toBe("running");
    } finally {
      await host.shutdown();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  },
  25_000,
);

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

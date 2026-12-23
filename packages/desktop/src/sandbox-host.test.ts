import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

import { createSandboxDesktopHost } from "./sandbox-host";

test("sandbox desktop host reuses project computer, bridges browser actions, and manages human takeover", async () => {
  const scriptsDir = await mkdtemp(join(tmpdir(), "loop-sandbox-scripts-"));
  await writeFile(
    join(scriptsDir, "browser_use.js"),
    "function(args){ return { ok: true, value: { url: args.address, controls: [] } }; }",
  );

  const leases: Record<
    string,
    { lease_id: string; holder: string; kind: string; expires_at: number }
  > = {};
  const operations: Array<{ name: string; arguments: Record<string, unknown> }> = [];
  const zones: unknown[] = [];
  let occupied = true;
  let createCalls = 0;

  const mockApi = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const url = req.url ?? "/";

    if (req.headers.authorization !== "Bearer synthetic-token") {
      res.writeHead(401).end(JSON.stringify({ detail: "unauthorized" }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers") {
      zones.push(req.headers["x-loop-time-zone"]);
      createCalls += 1;
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          sandbox_id: "sb-project-1",
          state: "running",
          generation: 1,
          desktop: true,
          idle_seconds: 1800,
        }),
      );
      return;
    }
    if (req.method === "PUT" && url === "/echo/computers/sb-project-1/bindings") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-project-1/lease") {
      if (occupied) {
        occupied = false;
        res
          .writeHead(409)
          .end(
            JSON.stringify({ detail: "Desktop is already controlled; release its lease first" }),
          );
        return;
      }
      const lease = {
        lease_id: `${body.kind}-lease-${Object.keys(leases).length + 1}`,
        holder: body.holder,
        kind: body.kind,
        expires_at: Date.now() / 1000 + body.seconds,
      };
      leases[lease.lease_id] = lease;
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(lease));
      return;
    }
    if (req.method === "DELETE" && url.startsWith("/echo/computers/sb-project-1/lease/")) {
      const id = url.split("/").pop()!;
      delete leases[id];
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ released: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-project-1/operations") {
      zones.push(req.headers["x-loop-time-zone"]);
      operations.push({ name: body.name, arguments: body.arguments });
      const action = body.arguments.action;
      let result: Record<string, unknown> = {};
      if (action === "resize") {
        expect(leases[body.lease_id]?.holder).toBe(body.actor.execution_id);
        result = { width: body.arguments.width, height: body.arguments.height };
      } else if (action === "open") result = { tab_id: "tab-1", url: body.arguments.url };
      else if (action === "inspect") result = { tab_id: "tab-1", url: "https://example.test/" };
      else if (action === "list_tabs")
        result = { active: "tab-1", tabs: [{ id: "tab-1", url: "https://example.test/" }] };
      else if (action === "evaluate") result = { value: { ok: true, value: { controls: [] } } };
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ request_id: body.request_id, status: "succeeded", result }));
      return;
    }
    res.writeHead(404).end();
  });

  mockApi.listen(0, "127.0.0.1");
  await once(mockApi, "listening");
  const port = (mockApi.address() as { port: number }).port;

  const host = createSandboxDesktopHost(
    scriptsDir,
    () => ({
      mode: "sandbox",
      autoSwitch: true,
      sandbox: { url: `http://127.0.0.1:${port}`, token: "synthetic-token" },
    }),
    () => true,
  );

  try {
    const controller = new AbortController();
    await host.execute(
      "chat-1",
      "proj-1",
      "Open page",
      0,
      { sessionId: "chat-1", operation: "open", url: "https://example.test/" },
      controller.signal,
    );
    const snap = await host.execute(
      "chat-1",
      "proj-1",
      "Open page",
      0,
      {
        sessionId: "chat-1",
        operation: "snapshot",
        expected: {
          tab: "browser-tab-1",
          origin: "https://example.test",
          address: "https://example.test/",
        },
      },
      controller.signal,
    );
    expect(snap).toEqual({ controls: [] });
    expect(createCalls).toBe(1);
    expect(await host.sandboxDesktop.status("chat-1")).toMatchObject({
      lastNavigationMs: expect.any(Number),
      lastAction: { name: "snapshot", durationMs: expect.any(Number) },
    });
    expect(zones.length).toBeGreaterThan(1);
    expect(new Set(zones)).toEqual(new Set([Intl.DateTimeFormat().resolvedOptions().timeZone]));
    expect(operations.filter((op) => op.arguments.action === "inspect")).toHaveLength(0);
    expect(operations.filter((op) => op.arguments.action === "evaluate")).toHaveLength(1);

    const sessions = host.sessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      id: "chat-1",
      engine: "sandbox",
      sandboxId: "sb-project-1",
    });

    // Watch stream requires no human lease.
    const watch = await host.sandboxDesktop.openStream("chat-1", "watch");
    expect(watch.authPayload).toEqual({ token: "synthetic-token", mode: "watch" });

    expect(Object.keys(leases)).toHaveLength(0);
    occupied = true;
    expect(await host.sandboxDesktop.resize?.("chat-1", 960, 1280)).toBe("busy");
    occupied = false;
    expect(await host.sandboxDesktop.resize?.("chat-1", 960, 1280, "dark")).toBe("applied");
    expect(operations.at(-1)).toEqual({
      name: "desktop",
      arguments: { action: "resize", width: 960, height: 1280, theme: "dark" },
    });
    // Human takeover acquires human lease and pauses agent operations until release.
    const taken = await host.sandboxDesktop.takeControl("chat-1");
    expect(taken.controller).toBe("human");
    const controlStream = await host.sandboxDesktop.openStream("chat-1", "control");
    expect(controlStream.authPayload.lease_id).toContain("human-lease");

    expect(await host.sandboxDesktop.resize?.("chat-1", 1280, 800)).toBe("applied");
    expect(Object.keys(leases)).toEqual([controlStream.authPayload.lease_id]);
    let resumed = false;
    const waitingOp = host
      .execute(
        "chat-1",
        "proj-1",
        "List tabs",
        1,
        { sessionId: "chat-1", operation: "list" },
        controller.signal,
      )
      .then((value) => {
        resumed = true;
        return value;
      });
    await new Promise((r) => setTimeout(r, 40));
    expect(resumed).toBe(false);

    const released = await host.sandboxDesktop.releaseControl("chat-1");
    expect(released.controller).toBe("none");
    await waitingOp;
    expect(resumed).toBe(true);
    expect(operations.some((op) => op.arguments.action === "list_tabs")).toBe(true);
  } finally {
    await host.shutdown();
    mockApi.close();
  }
});

test("sandbox desktop host restarts stopped desktop automatically for agent actions and human takeover", async () => {
  const scriptsDir = await mkdtemp(join(tmpdir(), "loop-sandbox-scripts-"));
  await writeFile(
    join(scriptsDir, "browser_use.js"),
    "function(args){ return { ok: true, value: { url: args.address, controls: [] } }; }",
  );

  let state: "running" | "stopped" = "running";
  let generation = 1;
  let startCalls = 0;
  let leaseCount = 0;

  const mockApi = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const url = req.url ?? "/";

    if (req.method === "POST" && url === "/echo/computers") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          sandbox_id: "sb-recover-1",
          state,
          generation,
          desktop: true,
          idle_seconds: 1800,
        }),
      );
      return;
    }
    if (req.method === "GET" && url === "/echo/computers/sb-recover-1") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          sandbox_id: "sb-recover-1",
          state,
          generation,
          desktop: true,
          idle_seconds: 1800,
        }),
      );
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-recover-1/start") {
      startCalls += 1;
      state = "running";
      generation += 1;
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          sandbox_id: "sb-recover-1",
          state,
          generation,
          desktop: true,
          idle_seconds: 1800,
        }),
      );
      return;
    }
    if (req.method === "PUT" && url === "/echo/computers/sb-recover-1/bindings") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-recover-1/lease") {
      if (state !== "running") {
        res
          .writeHead(409, { "Content-Type": "application/json" })
          .end(JSON.stringify({ detail: "Running desktop required" }));
        return;
      }
      leaseCount += 1;
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          lease_id: `${body.kind}-lease-${leaseCount}`,
          holder: body.holder,
          kind: body.kind,
          expires_at: Date.now() / 1000 + body.seconds,
        }),
      );
      return;
    }
    if (req.method === "DELETE" && url.startsWith("/echo/computers/sb-recover-1/lease/")) {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ released: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-recover-1/operations") {
      if (state !== "running") {
        res
          .writeHead(409, { "Content-Type": "application/json" })
          .end(JSON.stringify({ detail: "Running desktop required" }));
        return;
      }
      const action = body.arguments.action;
      let result: Record<string, unknown> = {};
      if (action === "inspect") result = { tab_id: "tab-1", url: "https://example.test/" };
      else if (action === "list_tabs")
        result = { active: "tab-1", tabs: [{ id: "tab-1", url: "https://example.test/" }] };
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ request_id: body.request_id, status: "succeeded", result }));
      return;
    }
    res.writeHead(404).end();
  });

  mockApi.listen(0, "127.0.0.1");
  await once(mockApi, "listening");
  const port = (mockApi.address() as { port: number }).port;

  const host = createSandboxDesktopHost(
    scriptsDir,
    () => ({
      mode: "sandbox",
      autoSwitch: true,
      sandbox: { url: `http://127.0.0.1:${port}`, token: "synthetic-token" },
    }),
    () => true,
  );

  try {
    const signal = new AbortController().signal;
    await host.execute(
      "chat-recover",
      "proj-1",
      "Initial list",
      0,
      { sessionId: "chat-recover", operation: "list" },
      signal,
    );
    host.taskSettled("chat-recover");

    // Simulate idle stop of the sandbox desktop container while the entry remains cached.
    state = "stopped";
    const listed = await host.execute(
      "chat-recover",
      "proj-1",
      "Resume list",
      1,
      { sessionId: "chat-recover", operation: "list" },
      signal,
    );
    expect(listed).toEqual({ tabs: [{ id: "tab-1", url: "https://example.test/" }] });
    expect(startCalls).toBe(1);

    // Human takeover also auto-recovers a stopped desktop.
    host.taskSettled("chat-recover");
    state = "stopped";
    const taken = await host.sandboxDesktop.takeControl("chat-recover");
    expect(taken.controller).toBe("human");
    expect(startCalls).toBe(2);
    await host.sandboxDesktop.releaseControl("chat-recover");

    // Watch stream reconnect also auto-recovers a stopped desktop.
    state = "stopped";
    const watch = await host.sandboxDesktop.openStream("chat-recover", "watch");
    expect(watch.authPayload).toEqual({ token: "synthetic-token", mode: "watch" });
    expect(startCalls).toBe(3);

    // Zoom remains WebView-only so Sandbox Desktop keeps 1:1 pointer coordinates.
    await expect(
      host.execute(
        "chat-recover",
        "proj-1",
        "Zoom page",
        2,
        {
          sessionId: "chat-recover",
          operation: "zoom",
          scale: 0.75,
          expected: {
            tab: "browser-tab-1",
            origin: "https://example.test",
            address: "https://example.test/",
          },
        },
        signal,
      ),
    ).rejects.toThrow("built-in WebView");
  } finally {
    await host.shutdown();
    mockApi.close();
  }
});

test("sandbox desktop host retries same-site navigation during observation without extra inspect calls", async () => {
  const scriptsDir = await mkdtemp(join(tmpdir(), "loop-sandbox-scripts-"));
  await writeFile(
    join(scriptsDir, "browser_use.js"),
    "function(args){ return { ok: true, value: { url: args.address, controls: [] } }; }",
  );

  const actions: string[] = [];
  const evaluateUrls: string[] = [];
  let crossed = false;
  const mockApi = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const url = req.url ?? "/";

    if (req.method === "POST" && url === "/echo/computers") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          sandbox_id: "sb-nav-1",
          state: "running",
          generation: 1,
          desktop: true,
          idle_seconds: 1800,
        }),
      );
      return;
    }
    if (req.method === "PUT" && url === "/echo/computers/sb-nav-1/bindings") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-nav-1/lease") {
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
    if (req.method === "DELETE" && url.startsWith("/echo/computers/sb-nav-1/lease/")) {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ released: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-nav-1/operations") {
      const action = String(body.arguments.action);
      actions.push(action);
      let result: Record<string, unknown> = {};
      if (action === "evaluate") {
        const script = String(body.arguments.script);
        const passedNext = script.includes("https://example.test/next");
        evaluateUrls.push(passedNext ? "https://example.test/next" : "https://example.test/start");
        expect(body.arguments.tab_id).toBe("tab-1");
        result = crossed
          ? { url: "https://other.test/login", value: { error: "Browser page changed" } }
          : passedNext
            ? {
                url: "https://example.test/next",
                value: { ok: true, value: { url: "https://example.test/next", controls: [] } },
              }
            : {
                url: "https://example.test/next",
                value: { ok: true, value: { waitingFor: "same-site navigation" } },
              };
      }
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ request_id: body.request_id, status: "succeeded", result }));
      return;
    }
    res.writeHead(404).end();
  });

  mockApi.listen(0, "127.0.0.1");
  await once(mockApi, "listening");
  const port = (mockApi.address() as { port: number }).port;

  const host = createSandboxDesktopHost(
    scriptsDir,
    () => ({
      mode: "sandbox",
      autoSwitch: true,
      sandbox: { url: `http://127.0.0.1:${port}`, token: "synthetic-token" },
    }),
    () => true,
  );

  try {
    const snap = await host.execute(
      "chat-nav",
      "proj-1",
      "Read redirected page",
      0,
      {
        sessionId: "chat-nav",
        operation: "snapshot",
        expected: {
          tab: "browser-tab-1",
          origin: "https://example.test",
          address: "https://example.test/start",
        },
      },
      new AbortController().signal,
    );
    expect(snap).toEqual({ url: "https://example.test/next", controls: [] });
    expect(actions).toEqual(["evaluate", "evaluate"]);
    expect(evaluateUrls).toEqual(["https://example.test/start", "https://example.test/next"]);
    crossed = true;
    await expect(
      host.execute(
        "chat-nav",
        "proj-1",
        undefined,
        0,
        {
          sessionId: "chat-nav",
          operation: "snapshot",
          expected: {
            tab: "browser-tab-1",
            origin: "https://example.test",
            address: "https://example.test/next",
          },
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow("Browser tab or site changed");
    expect(actions).toHaveLength(3);
  } finally {
    await host.shutdown();
    mockApi.close();
  }
});

test("sandbox desktop host drops stale sessions when loop-sandbox shuts down or stops the desktop", async () => {
  const scriptsDir = await mkdtemp(join(tmpdir(), "loop-sandbox-scripts-"));
  let state: "running" | "stopped" = "running";

  const mockApi = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const url = req.url ?? "/";

    if (req.method === "POST" && url === "/echo/computers") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          sandbox_id: "sb-health-1",
          state,
          generation: 1,
          desktop: true,
          idle_seconds: 1800,
        }),
      );
      return;
    }
    if (req.method === "GET" && url === "/echo/computers/sb-health-1") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          sandbox_id: "sb-health-1",
          state,
          generation: 1,
          desktop: true,
          idle_seconds: 1800,
        }),
      );
      return;
    }
    if (req.method === "PUT" && url === "/echo/computers/sb-health-1/bindings") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-health-1/lease") {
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
    if (req.method === "DELETE" && url.startsWith("/echo/computers/sb-health-1/lease/")) {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ released: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-health-1/operations") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          request_id: body.request_id,
          status: "succeeded",
          result: { active: "tab-1", tabs: [{ id: "tab-1", url: "https://example.test/" }] },
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });

  mockApi.listen(0, "127.0.0.1");
  await once(mockApi, "listening");
  const port = (mockApi.address() as { port: number }).port;

  const host = createSandboxDesktopHost(
    scriptsDir,
    () => ({
      mode: "sandbox",
      autoSwitch: true,
      sandbox: { url: `http://127.0.0.1:${port}`, token: "synthetic-token" },
    }),
    () => true,
    { probeIntervalMs: 25, probeTimeoutMs: 200 },
  );

  try {
    const signal = new AbortController().signal;
    await host.execute(
      "chat-stop",
      "proj-1",
      "Check desktop",
      0,
      { sessionId: "chat-stop", operation: "list" },
      signal,
    );
    host.taskSettled("chat-stop");
    expect(host.sessions()).toHaveLength(1);
    expect(host.sessions()[0]?.closesAt).toBeTypeOf("number");

    // Remote desktop stops while loop-sandbox is still up.
    state = "stopped";
    await new Promise((r) => setTimeout(r, 40));
    host.sessions();
    await vi.waitFor(() => expect(host.sessions()).toEqual([]));

    // Re-create a running session, then shut down the loop-sandbox server completely.
    state = "running";
    await host.execute(
      "chat-down",
      "proj-1",
      "Check server down",
      0,
      { sessionId: "chat-down", operation: "list" },
      signal,
    );
    host.taskSettled("chat-down");
    expect(host.sessions()).toHaveLength(1);

    mockApi.closeAllConnections();
    await new Promise<void>((resolve) => mockApi.close(() => resolve()));

    await new Promise((r) => setTimeout(r, 40));
    host.sessions();
    await vi.waitFor(() => expect(host.sessions()).toEqual([]));
  } finally {
    await host.shutdown();
    mockApi.close();
  }
});

test("sandbox desktop host expires idle sessions after idleMs", async () => {
  const scriptsDir = await mkdtemp(join(tmpdir(), "loop-sandbox-scripts-"));
  const mockApi = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const url = req.url ?? "/";

    if (req.method === "POST" && url === "/echo/computers") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          sandbox_id: "sb-idle-1",
          state: "running",
          generation: 1,
          desktop: true,
          idle_seconds: 1800,
        }),
      );
      return;
    }
    if (req.method === "PUT" && url === "/echo/computers/sb-idle-1/bindings") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-idle-1/lease") {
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
    if (req.method === "DELETE" && url.startsWith("/echo/computers/sb-idle-1/lease/")) {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ released: true }));
      return;
    }
    if (req.method === "POST" && url === "/echo/computers/sb-idle-1/operations") {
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

  const host = createSandboxDesktopHost(
    scriptsDir,
    () => ({
      mode: "sandbox",
      autoSwitch: true,
      sandbox: { url: `http://127.0.0.1:${port}`, token: "synthetic-token" },
    }),
    () => true,
    { idleMs: 50, probeIntervalMs: 60_000 },
  );

  try {
    await host.execute(
      "chat-idle",
      "proj-1",
      "Idle test",
      0,
      { sessionId: "chat-idle", operation: "list" },
      new AbortController().signal,
    );
    host.taskSettled("chat-idle");
    expect(host.sessions()).toHaveLength(1);
    await vi.waitFor(() => expect(host.sessions()).toEqual([]));
  } finally {
    await host.shutdown();
    mockApi.close();
  }
});

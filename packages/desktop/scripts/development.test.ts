import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { WebSocket } from "ws";
import { expect, test } from "vitest";

test("desktop worker exits cleanly if the supervisor disconnects during shutdown", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-desktop-ipc-"));
  const child = fork(new URL("./development-worker.ts", import.meta.url), [], {
    execArgv: [
      "--import",
      pathToFileURL(resolve(import.meta.dirname, "../node_modules/tsx/dist/loader.mjs")).href,
      "--conditions=loop-source",
    ],
    env: {
      ...process.env,
      LOOP_DATA_DIR: directory,
      LOOP_DESKTOP_STATE_DIR: directory,
      LOOP_DESKTOP_TOKEN: "synthetic-development",
    },
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  const exited = once(child, "exit");
  let diagnostic = "";
  child.stderr?.setEncoding("utf8").on("data", (text) => {
    diagnostic += text;
  });
  const timer = setTimeout(() => child.kill(), 15_000);
  try {
    const [ready] = await Promise.race([once(child, "message"), exited]);
    expect(ready, diagnostic).toMatchObject({ event: "ready" });
    child.send({ id: 2, action: "prepare", stop: true, expectedTasks: 1 });
    expect((await once(child, "message"))[0]).toMatchObject({ id: 2, ok: true, value: false });
    child.send({ id: 1, action: "shutdown" });
    child.disconnect();
    expect((await exited)[0], diagnostic).toBe(0);
    expect(diagnostic).not.toContain("ERR_IPC_CHANNEL_CLOSED");
  } finally {
    clearTimeout(timer);
    child.kill();
    await exited;
    await rm(directory, { recursive: true, force: true });
  }
}, 20_000);

test("desktop development keeps Vite connected and restores event streams without a page reload", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-desktop-dev-"));
  const desktop = resolve(import.meta.dirname, "..");
  const backendSource = resolve(desktop, "../web-ui/src/backend/browser-tool-description.ts");
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "--conditions=loop-source", join(import.meta.dirname, "development.ts")],
    {
      cwd: desktop,
      env: {
        ...process.env,
        LOOP_DATA_DIR: join(directory, "data"),
        LOOP_DESKTOP_STATE_DIR: directory,
        LOOP_DESKTOP_TOKEN: "synthetic-development",
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const exited = once(child, "exit");
  let diagnostic = "";
  child.stderr.on("data", (chunk) => {
    diagnostic += chunk;
  });
  const lines = createInterface({ input: child.stdout });
  let socket: WebSocket | undefined;
  const timer = setTimeout(() => child.kill(), 55_000);
  try {
    let url = "";
    for await (const line of lines) {
      if (!line.startsWith("{")) continue;
      const message = JSON.parse(line);
      if (message.event === "ready") {
        url = message.url;
        break;
      }
    }
    expect(url, diagnostic).toBeTruthy();
    expect((await fetch(url)).status).toBe(401);
    const login = await fetch(url + "/__desktop/bootstrap?token=synthetic-development", {
      redirect: "manual",
    });
    const headers = { cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    expect((await fetch(url + "/api/workspaces", { headers })).status, diagnostic).toBe(200);
    const html = await (await fetch(url, { headers })).text();
    expect(html).toContain("/@vite/client");
    const entry = html.match(/src="([^"]+scripts\/development-notice\.ts)"/)![1]!;
    const notice = await (await fetch(url + entry, { headers })).text();
    expect(notice).toContain("titlebar");
    expect(notice).toContain("/__desktop/state");
    expect(await (await fetch(url + "/__desktop/state", { headers })).json()).toEqual({
      phase: "disabled",
    });
    expect(html).toContain("/@react-refresh");
    const source = await (await fetch(url + "/main.tsx", { headers })).text();
    expect(source).not.toContain("startPwa();");
    const client = await (await fetch(url + "/@vite/client", { headers })).text();
    const token = /const wsToken = "([^"]+)"/.exec(client)?.[1];
    expect(token).toBeTruthy();
    socket = new WebSocket(url.replace("http:", "ws:") + "/?token=" + token, "vite-hmr", {
      headers: { ...headers, origin: url },
    });
    const messages: { type: string; event?: string; updates?: { path: string }[] }[] = [];
    socket.on("message", (data) => messages.push(JSON.parse(String(data))));
    await once(socket, "open");
    const css = "/components/settings/GeneralSettings.css";
    expect((await fetch(url + css, { headers })).status).toBe(200);
    await utimes(resolve(desktop, "../web-ui/src/frontend" + css), new Date(), new Date());
    await expect
      .poll(() =>
        messages.some((message) => message.updates?.some((update) => update.path === css)),
      )
      .toBe(true);
    const connect = async () => {
      const response = await fetch(url + "/api/workspaces/events", {
        headers,
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return;
      }
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let frame = "";
      while (!frame.includes("\n\n")) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("Missing initial workspace event");
        frame += chunk.value;
      }
      const data = JSON.parse(frame.split("data: ")[1]!);
      expect(data.type).toBe("lists.reset");
      return { reader, streamId: data.streamId as string };
    };
    const original = (await connect())!;
    await utimes(backendSource, new Date(), new Date());
    expect((await original.reader.read()).done).toBe(true);
    const [next, sessions] = await Promise.all([
      connect(),
      fetch(url + "/api/sessions?scope=global", { headers }),
    ]);
    expect(sessions.status).toBe(200);
    expect(next).toBeDefined();
    expect(next!.streamId).not.toBe(original.streamId);
    await next!.reader.cancel();
    expect(messages.filter((message) => message.event === "loop:backend-restart")).toHaveLength(1);
    expect(socket.readyState).toBe(WebSocket.OPEN);
    expect(messages.some((message) => message.type === "full-reload")).toBe(false);
    expect((await fetch(url + "/api/workspaces", { headers })).status).toBe(200);
    socket.close();
    child.stdin.write(JSON.stringify({ id: 1, action: "shutdown" }) + "\n");
    expect((await exited)[0], diagnostic).toBe(0);
  } finally {
    clearTimeout(timer);
    socket?.terminate();
    child.kill();
    lines.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);

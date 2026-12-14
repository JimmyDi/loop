import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { expect, test } from "vitest";
import { McpManager } from "@loop/coding-agent";

import { createRouter } from "../router";
import type { SessionRegistry } from "../session-registry";

test("local-only MCP CRUD saves write-only settings and never waits for discovery", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-mcp-route-"));
  const manager = new McpManager(join(directory, "mcp.json"), async () => new Promise(() => {}));
  const route = createRouter({} as SessionRegistry, undefined, undefined, manager);
  const request = (path: string, method = "GET", body?: unknown, headers?: HeadersInit) =>
    route(
      new Request("http://localhost/api/settings/mcp" + path, {
        method,
        headers: { "Content-Type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  const config = {
    id: "example",
    name: "Example",
    enabled: true,
    transport: "http",
    url: "https://example.com/mcp",
    toolTimeoutSeconds: 180,
    bearerTokenEnv: "",
    headers: [{ key: "X-Example", value: "synthetic-value" }],
    envHeaders: [],
  };
  try {
    const response = await request("", "POST", config);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.servers[0]).toMatchObject({
      status: "connecting",
      toolTimeoutSeconds: 180,
      headers: [{ key: "X-Example", value: "", saved: true }],
    });
    expect(JSON.stringify(body)).not.toContain("synthetic-value");
    expect((await request("", "POST", config)).status).toBe(409);
    expect((await request("/example", "PUT", { ...body.servers[0], name: "Renamed" })).status).toBe(
      200,
    );
    expect((await request("/example/enabled", "PATCH", { enabled: false })).status).toBe(200);
    expect((await request("/example/enabled", "PATCH", { enabled: "yes" })).status).toBe(400);
    expect((await request("", "POST", config, { Origin: "https://example.com" })).status).toBe(403);
    expect((await request("/example", "PUT", { ...config, id: "other" })).status).toBe(400);
    expect((await request("/missing/retry", "POST")).status).toBe(404);
    expect((await request("/example", "DELETE")).status).toBe(200);
    expect(await (await request("")).json()).toEqual({ servers: [] });
  } finally {
    await manager.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("an MCP argument update preserves saved STDIO values for the same command and directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-mcp-route-"));
  const file = join(directory, "mcp.json");
  const manager = new McpManager(file);
  const route = createRouter({} as SessionRegistry, undefined, undefined, manager);
  const update = (body: unknown) =>
    route(
      new Request("http://localhost/api/settings/mcp/example", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  const env = [{ key: "EXAMPLE", value: "synthetic-value" }];
  const config = {
    id: "example",
    name: "Example",
    enabled: false,
    transport: "stdio",
    command: "node",
    args: ["--help"],
    env,
    envVars: [],
    cwd: "",
  };
  try {
    await manager.save(config, true);
    const [view] = await manager.list();
    const edited = { ...view, args: ["--version"], toolTimeoutSeconds: 180 };
    const changedCommand = await update({ ...edited, command: "other" });
    expect(changedCommand.status).toBe(400);
    expect(await changedCommand.json()).toMatchObject({ code: "mcp_secret_required" });
    expect((await update({ ...edited, cwd: directory })).status).toBe(400);
    const saved = await update(edited);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      servers: [
        {
          args: edited.args,
          toolTimeoutSeconds: 180,
          env: [{ key: "EXAMPLE", value: "", saved: true }],
        },
      ],
    });
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      version: 1,
      servers: [{ ...config, args: edited.args, toolTimeoutSeconds: edited.toolTimeoutSeconds }],
    });
  } finally {
    await manager.close();
    await rm(directory, { recursive: true, force: true });
  }
});

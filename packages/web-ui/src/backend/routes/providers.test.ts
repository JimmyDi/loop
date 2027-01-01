import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { expect, test, vi } from "vitest";
import { providerRoutes } from "./providers";

import { ProviderSettings } from "../providers/provider-settings";
import { ProjectStore } from "../projects/project-store";
import { createLoopBridge } from "../loop";
import { SessionRegistry } from "../session-registry";
import { createRouter } from "../router";

test("provider API saves without returning credentials and rejects updates during session activity", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".provider-test-"));
  const settings = new ProviderSettings(join(root, "provider.json"));
  const registry = new SessionRegistry(
    new ProjectStore(join(root, "projects.json")),
    createLoopBridge(root, settings),
  );
  const router = createRouter(registry, settings);
  const body = {
    name: "Gateway",
    baseUrl: "http://localhost:8080/v1",
    id: "gateway",
    kind: "custom",
    api: "openai-completions",
    models: [{ id: "gpt-5.5" }],
    authentication: "apiKey",
    apiKey: "test-secret",
  };
  const request = (method = "GET", origin?: string) =>
    router(
      new Request(
        "http://localhost/api/settings/providers" + (method === "PUT" ? "/gateway" : ""),
        {
          method,
          headers: { "Content-Type": "application/json", ...(origin ? { origin } : {}) },
          body: method === "PUT" || method === "POST" ? JSON.stringify(body) : undefined,
        },
      ),
    );

  try {
    const settings = await (await request()).json();
    expect(settings.providers).toEqual([]);
    expect(settings.protocols).toContain("google-generative-ai");
    for (const method of ["GET", "PUT"]) {
      expect(
        (
          await router(
            new Request("http://localhost/api/settings/provider", {
              method,
            }),
          )
        ).status,
      ).toBe(404);
    }
    expect((await request("POST", "https://foreign.example")).status).toBe(403);
    const saved = await request("POST");

    expect(saved.status).toBe(200);
    expect(await saved.text()).not.toContain("test-secret");
    expect((await (await request()).json()).providers[0]).toMatchObject({
      id: "gateway",
      hasApiKey: true,
    });
    const project = await registry.projects.add(root);
    const controller = await registry.create(project.id);

    expect(controller.session.model.provider).toBe("gateway");
    let release!: () => void;
    const operation = controller.command(
      "model",
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    expect((await request("PUT")).status).toBe(409);
    release();
    await operation;
    let finish!: () => void;
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const configuration = registry.configure(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
          started();
        }),
    );

    await ready;
    await expect(registry.create(project.id)).rejects.toThrow("provider_busy");
    finish();
    await configuration;
  } finally {
    await registry.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("provider collection CRUD validates identity, redacts secrets and applies busy guards to deletion", async () => {
  const root = await mkdtemp(join(import.meta.dirname, ".provider-test-"));
  const settings = new ProviderSettings(join(root, "provider.json"));
  const registry = new SessionRegistry(
    new ProjectStore(join(root, "projects.json")),
    createLoopBridge(root, settings),
  );
  const router = createRouter(registry, settings);
  const input = {
    id: "example",
    kind: "custom",
    name: "Example",
    baseUrl: "http://localhost:8080/v1",
    api: "openai-completions",
    models: [{ id: "test" }],
    authentication: "apiKey",
    apiKey: "test-secret",
  };
  const request = (path = "", method = "GET", body?: unknown) =>
    router(
      new Request("http://localhost/api/settings/providers" + path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  try {
    expect((await (await request()).json()).providers).toEqual([]);
    expect((await request("", "POST", input)).status).toBe(200);
    expect((await request("", "POST", input)).status).toBe(409);
    expect(await (await request()).text()).not.toContain("test-secret");
    expect((await request("/different", "PUT", input)).status).toBe(400);
    expect(
      (await request("/example", "PUT", { ...input, apiKey: undefined, name: "Renamed" })).status,
    ).toBe(200);
    let finish!: () => void;
    const work = registry.configure(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    expect((await request("/example", "DELETE")).status).toBe(409);
    finish();
    await work;
    const deleted = await request("/example", "DELETE");
    expect(deleted.status).toBe(200);
    expect((await deleted.json()).providers).toEqual([]);
    expect((await request("/example", "DELETE")).status).toBe(404);
  } finally {
    await registry.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("opted-in provider analytics reports validation without provider data", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", send);
  vi.stubEnv("LOOP_ANALYTICS", "1");
  vi.stubEnv("LOOP_ANALYTICS_ORIGIN", "https://metrics.example.org");
  vi.stubEnv("DO_NOT_TRACK", undefined);
  try {
    const url = new URL("https://example.org/api/settings/providers");
    const route = providerRoutes({} as SessionRegistry, {} as ProviderSettings);
    await expect(
      route(
        new Request(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "hidden-provider" }),
        }),
        url,
      ),
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(String(send.mock.calls[0]![1]?.body)).not.toContain("hidden-provider");
    expect(JSON.parse(String(send.mock.calls[0]![1]?.body)).counts).toEqual([
      { event: "app.provider_save", action: "create", result: "invalid", count: 1 },
    ]);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

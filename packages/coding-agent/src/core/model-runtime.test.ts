import { getRequestListener } from "@hono/node-server";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { expect, test } from "vitest";
import {
  createModels,
  createProvider,
  createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import { getApiProviders } from "@earendil-works/pi-ai/compat";

import {
  createModelRuntime,
  createProviderRuntime,
  createSessionStreamFn,
  getModelEfforts,
  getProviderProtocols,
  resolveModelOutputTokens,
} from "./model-runtime";
import type { ModelRuntime } from "./model-runtime";
import { ContextBudgetExceededError } from "./context-budget";
import type { ContextBudget } from "./context-budget";

test("session dispatch emits budgets before the model, blocks overflow and respects cancellation", async () => {
  const model: Model<"openai-completions"> = {
    id: "test",
    provider: "test",
    api: "openai-completions",
    name: "Test",
    baseUrl: "https://example.invalid",
    input: ["text"],
    reasoning: false,
    contextWindow: 4096,
    maxTokens: 512,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const budgets: ContextBudget[] = [];
  const order: string[] = [];
  const captured: Context[] = [];
  const nativeStream = createAssistantMessageEventStream();
  const runtime: ModelRuntime = {
    getModel: () => model,
    getModels: () => [model],
    checkModel: async () => {},
    streamSimple: (_model, context, options, metadata) => {
      expect(metadata).toBeUndefined();
      order.push("model");
      captured.push(structuredClone(context));
      expect(options?.maxTokens).toBe(512);
      expect(context.messages[1]?.content).toBe("Host context");
      return nativeStream;
    },
  };
  const dispatch = createSessionStreamFn(
    runtime,
    [{ userTurn: 0, content: "Host context", timestamp: 2 }],
    (projection) => {
      expect(projection.sources).toEqual([
        { type: "history", messageIndex: 0 },
        { type: "runtime-context", snapshotIndex: 0, userTurn: 0, messageIndex: 0, skills: [] },
      ]);
      order.push("used");
    },
    (budget) => {
      budgets.push(budget);
      order.push("budget");
    },
  );
  const context = { messages: [{ role: "user" as const, content: "hello", timestamp: 1 }] };
  const metadata = {
    historyMessageCount: 1,
    sources: [{ type: "history" as const, messageIndex: 0 }],
  };
  expect(await dispatch(model, context, { maxRetries: 0 }, metadata)).toBe(nativeStream);
  expect(order).toEqual(["budget", "used", "model"]);
  expect(captured[0]?.messages[1]?.content).toBe("Host context");
  expect(budgets[0]?.reservedOutputTokens).toBe(512);
  order.length = 0;
  expect(() =>
    dispatch(
      model,
      { messages: [{ ...context.messages[0]!, content: "x".repeat(20000) }] },
      undefined,
      metadata,
    ),
  ).toThrow(ContextBudgetExceededError);
  expect(order).toEqual(["budget"]);
  expect(budgets[1]?.fits).toBe(false);
  order.length = 0;
  const controller = new AbortController();
  controller.abort(new Error("Cancelled"));
  expect(() => dispatch(model, context, { signal: controller.signal })).toThrow("Cancelled");
  expect(order).toEqual([]);
  expect(captured).toHaveLength(1);
  expect(context.messages).toHaveLength(1);
});

test("the provider adapter and session share one retry budget after a failed fetch", async () => {
  const runtime = createProviderRuntime({
    id: "fixture",
    name: "Fixture",
    kind: "custom",
    api: "openai-completions",
    baseUrl: "https://example.invalid/v1",
    authentication: "none",
    models: [{ id: "fixture" }],
  });
  const model = runtime.getModel("fixture", "fixture")!;
  const retries: number[] = [];
  let requests = 0;
  const dispatch = createSessionStreamFn(
    runtime,
    [],
    () => {},
    () => {},
    undefined,
    undefined,
    ({ attempt }) => retries.push(attempt),
  );
  const body =
    'data: {"id":"fixture","choices":[{"index":0,"delta":{"content":"Recovered"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  const stream = await dispatch(
    model,
    { messages: [{ role: "user", content: "Hello", timestamp: 0 }] },
    {
      fetch: async () => {
        requests++;
        if (requests === 1) throw new TypeError("fetch failed");
        if (requests === 2) {
          return new Response('{"error":{"message":"Service unavailable"}}', {
            status: 503,
            headers: { "content-type": "application/json", "retry-after": "0" },
          });
        }
        return new Response(body, { headers: { "content-type": "text/event-stream" } });
      },
    },
    { historyMessageCount: 1, sources: [{ type: "history", messageIndex: 0 }] },
  );
  expect(await stream.result()).toMatchObject({
    stopReason: "stop",
    content: [{ type: "text", text: "Recovered" }],
  });
  expect(requests).toBe(3);
  expect(retries).toEqual([1, 2]);
});

test("native adapters report payload caps while retaining preflight reasoning capacity", async () => {
  for (const [api, adaptive, expected] of [
    ["openai-completions", false, 16000],
    ["openai-responses", false, 16000],
    ["anthropic-messages", false, 24192],
    ["anthropic-messages", true, 16000],
  ] as const) {
    const runtime = createProviderRuntime({
      id: "fixture",
      name: "Fixture",
      kind: "custom",
      api,
      baseUrl: "https://example.invalid/v1",
      authentication: "none",
      models: [{ id: "fixture", contextWindow: 200000, maxTokens: 128000 }],
    });
    const model = runtime.getModel("fixture", "fixture")!;
    model.compat = { ...model.compat, forceAdaptiveThinking: adaptive };
    const context = { messages: [{ role: "user" as const, content: "Hello", timestamp: 0 }] };
    const metadata = {
      historyMessageCount: 1,
      sources: [{ type: "history" as const, messageIndex: 0 }],
    };
    const budgets: ContextBudget[] = [];
    const dispatch = createSessionStreamFn(
      runtime,
      [],
      () => {},
      (budget) => budgets.push(budget),
    );
    let transportCalls = 0;
    const stream = await dispatch(
      model,
      context,
      {
        maxTokens: 16000,
        reasoning: "medium",
        maxRetries: 0,
        fetch: async () => {
          transportCalls++;
          throw new Error("Fixture transport stopped");
        },
      },
      metadata,
    );
    expect((await stream.result()).stopReason).toBe("error");
    expect(transportCalls).toBeGreaterThan(0);
    expect(budgets[0]?.reservedOutputTokens).toBe(expected);
    expect(budgets.at(-1)?.requestOutputTokenLimit).toBe(expected);
    expect(model.maxTokens).toBe(128000);

    transportCalls = 0;
    const blocked = await dispatch(
      model,
      context,
      {
        maxTokens: 16000,
        reasoning: "medium",
        maxRetries: 0,
        onPayload: (payload) => ({
          ...(payload as Record<string, unknown>),
          [api === "openai-responses"
            ? "max_output_tokens"
            : api === "anthropic-messages"
              ? "max_tokens"
              : "max_completion_tokens"]: expected + 1,
        }),
        fetch: async () => {
          transportCalls++;
          throw new Error("Must not reach transport");
        },
      },
      metadata,
    );
    const result = await blocked.result();
    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toContain("reserved output budget");
    expect(transportCalls).toBe(0);
  }
});

test("preflight does not shrink desired output capacity to accommodate oversized input", () => {
  const runtime = createProviderRuntime({
    id: "fixture",
    name: "Fixture",
    kind: "custom",
    api: "anthropic-messages",
    baseUrl: "https://example.invalid/v1",
    authentication: "none",
    models: [{ id: "fixture", contextWindow: 32000, maxTokens: 28000 }],
  });
  const model = runtime.getModel("fixture", "fixture")!;
  const budgets: ContextBudget[] = [];
  const dispatch = createSessionStreamFn(
    runtime,
    [],
    () => {},
    (budget) => budgets.push(budget),
  );
  expect(resolveModelOutputTokens(model, { maxTokens: 16000, reasoning: "medium" })).toBe(24192);
  expect(() =>
    dispatch(
      model,
      { messages: [{ role: "user", content: "x".repeat(30000), timestamp: 0 }] },
      { maxTokens: 16000, reasoning: "medium" },
      { historyMessageCount: 1, sources: [{ type: "history", messageIndex: 0 }] },
    ),
  ).toThrow(ContextBudgetExceededError);
  expect(budgets[0]?.reservedOutputTokens).toBe(24192);
});

test("host model registry handles auth and requests without environment credentials", async () => {
  const model: Model<"openai-completions"> = {
    id: "test",
    name: "test",
    provider: "test-provider",
    api: "openai-completions",
    baseUrl: "https://example.invalid",
    input: ["text"],
    reasoning: false,
    contextWindow: 4096,
    maxTokens: 128,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  let authenticated = false;
  let requests = 0;
  const models = createModels({
    authContext: { env: async () => undefined, fileExists: async () => false },
  });
  const response = createAssistantMessageEventStream();
  const message: AssistantMessage = {
    role: "assistant",
    content: [{ type: "text", text: "ok" }],
    api: model.api,
    provider: model.provider,
    model: model.id,
    timestamp: 1,
    stopReason: "stop",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };

  response.push({ type: "done", reason: "stop", message });

  const request = () => {
    requests++;
    return response;
  };

  models.setProvider(
    createProvider({
      id: model.provider,
      models: [model],
      auth: {
        apiKey: {
          name: "Test",
          resolve: async () => (authenticated ? { auth: { apiKey: "test-only" } } : undefined),
        },
      },
      api: { stream: request, streamSimple: request },
    }),
  );

  const runtime = createModelRuntime({ models, provider: model.provider });

  await expect(runtime.checkModel(model)).rejects.toThrow("authentication");
  expect(requests).toBe(0);
  authenticated = true;
  await runtime.checkModel(model);

  const stream = await runtime.streamSimple(model, { messages: [] });

  expect(await stream.result()).toEqual(message);
  expect(requests).toBe(1);
  expect(runtime.getModel(model.provider, model.id)).toEqual(model);
  expect(runtime.getModel(model.provider, "missing")).toBeUndefined();
});

test("default OpenAI model keeps Responses unless a custom gateway is configured", () => {
  const native = createModelRuntime({ provider: "openai", modelId: "gpt-5.5", baseUrl: "" });
  const gateway = createModelRuntime({
    provider: "openai",
    modelId: "gpt-5.5",
    baseUrl: "http://localhost:8080/api/openai/v1",
    apiKey: "test-only",
  });

  expect(native.getModel("openai", "gpt-5.5")).toMatchObject({
    api: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
  });
  expect(gateway.getModel("openai", "gpt-5.5")).toMatchObject({
    api: "openai-completions",
    baseUrl: "http://localhost:8080/api/openai/v1",
    reasoning: true,
    maxTokens: 4096,
  });
  expect(gateway.getModels().filter((model) => model.provider === "openai").length).toBe(
    native.getModels().filter((model) => model.provider === "openai").length,
  );
});

test("custom named gateways reuse catalog capabilities for known OpenAI models", async () => {
  const runtime = createModelRuntime({
    provider: "example-gateway",
    modelId: "gpt-5.5",
    baseUrl: "http://localhost:8080/api/openai/v1",
    apiKey: "test-only",
  });
  const model = runtime.getModel("example-gateway", "gpt-5.5")!;

  expect(model).toMatchObject({
    api: "openai-completions",
    reasoning: true,
    input: ["text", "image"],
  });
  expect(getModelEfforts(model)).toEqual(["default", "off", "low", "medium", "high", "xhigh"]);
  await runtime.checkModel(model);
});

test("provider registries isolate keys and preserve builtin model-specific endpoints", async () => {
  const { createProviderRuntime, getProviderCatalog } = await import("./model-runtime");
  const { builtinModels } = await import("@earendil-works/pi-ai/providers/all");
  const catalog = builtinModels();
  for (const entry of getProviderCatalog()) {
    const runtime = createProviderRuntime({
      ...entry,
      kind: "builtin",
      authentication: "apiKey",
      apiKey: "test-only",
    });
    for (const model of runtime.getModels()) {
      const original = catalog.getModel(entry.id, model.id)!;
      expect(model.baseUrl).toBe(original.baseUrl);
      expect(model.api).toBe(original.api);
    }
  }
  const config = {
    id: "example",
    kind: "custom" as const,
    name: "Example",
    baseUrl: "http://localhost:8080/v1",
    api: "openai-completions",
    models: [{ id: "one", contextWindow: 1000 }],
    authentication: "none" as const,
  };
  const runtime = createProviderRuntime(config);
  expect(runtime.getModel("example", "one")?.maxTokens).toBe(1000);
  expect(runtime.getModel("openai", "one")).toBeUndefined();
});

test("every pi-ai chat protocol can be listed and configured for a custom gateway", () => {
  const protocols = getProviderProtocols();
  expect(protocols).toEqual(
    getApiProviders()
      .map(({ api }) => api)
      .sort(),
  );
  expect(protocols).toContain("google-generative-ai");
  for (const api of protocols) {
    const runtime = createProviderRuntime({
      id: "fixture",
      name: "Fixture",
      kind: "custom",
      api,
      baseUrl: "https://example.invalid/proxy",
      authentication: "none",
      models: [{ id: "example" }],
    });
    expect(runtime.getModel("fixture", "example")).toMatchObject({
      api,
      baseUrl: "https://example.invalid/proxy",
    });
  }
});

test("custom Gemini streams from its configured gateway", async () => {
  const runtime = createProviderRuntime({
    id: "google",
    name: "Gemini gateway",
    kind: "custom",
    api: "google-generative-ai",
    baseUrl: "https://example.invalid/proxy/v1beta",
    authentication: "none",
    models: [{ id: "gemini-4-neon" }],
  });
  const model = runtime.getModel("google", "gemini-4-neon")!;
  const requests: string[] = [];
  const stream = await runtime.streamSimple(
    model,
    { messages: [{ role: "user", content: "Hello", timestamp: 0 }] },
    {
      fetch: async (input) => {
        const url = new URL(input instanceof Request ? input.url : input);
        requests.push(url.origin + url.pathname);
        return new Response(
          'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"OK"}]},"finishReason":"STOP"}]}\n\n',
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    },
  );
  expect(await stream.result()).toMatchObject({
    stopReason: "stop",
    content: [{ type: "text", text: "OK" }],
  });
  expect(requests).toEqual([
    "https://example.invalid/proxy/v1beta/models/gemini-4-neon:streamGenerateContent",
  ]);
});

test("custom protocols use native model streams with isolated endpoint credentials", async () => {
  const { createProviderRuntime } = await import("./model-runtime");
  const requests: { path: string; key: string | null; model: string }[] = [];
  const server = await serveTest({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.json();
      const path = new URL(request.url).pathname;
      expect(body.tools.map((tool: { name: string }) => tool.name)).toEqual(["read", "codemode"]);
      requests.push({
        path,
        key: request.headers.get("authorization") ?? request.headers.get("x-api-key"),
        model: body.model,
      });
      const events = path.endsWith("/responses")
        ? [
            {
              type: "response.created",
              response: {
                id: "test-response",
                object: "response",
                status: "in_progress",
                output: [],
              },
            },
            {
              type: "response.output_item.added",
              output_index: 0,
              item: { id: "test-message", type: "message", role: "assistant", content: [] },
            },
            {
              type: "response.content_part.added",
              item_id: "test-message",
              output_index: 0,
              content_index: 0,
              part: { type: "output_text", text: "", annotations: [] },
            },
            {
              type: "response.output_text.delta",
              item_id: "test-message",
              output_index: 0,
              content_index: 0,
              delta: "OK",
            },
            {
              type: "response.output_item.done",
              output_index: 0,
              item: {
                id: "test-message",
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "OK", annotations: [] }],
              },
            },
            {
              type: "response.completed",
              response: {
                id: "test-response",
                status: "completed",
                usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
              },
            },
          ]
        : [
            {
              type: "message_start",
              message: {
                id: "test-message",
                type: "message",
                role: "assistant",
                model: body.model,
                content: [],
                usage: { input_tokens: 1, output_tokens: 0 },
              },
            },
            { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
            { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } },
            { type: "content_block_stop", index: 0 },
            {
              type: "message_delta",
              delta: { stop_reason: "end_turn", stop_sequence: null },
              usage: { output_tokens: 1 },
            },
            { type: "message_stop" },
          ];
      return new Response(
        events
          .map((event) => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n")
          .join(""),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  });
  try {
    for (const [id, api] of [
      ["responses", "openai-responses"],
      ["anthropic", "anthropic-messages"],
    ] as const) {
      const runtime = createProviderRuntime({
        id,
        kind: "custom",
        name: id,
        api,
        baseUrl: new URL("/" + id + "/v1", server.url).href,
        authentication: "apiKey",
        apiKey: id + "-test-key",
        models: [{ id: "same-model" }],
      });
      const model = runtime.getModel(id, "same-model")!;
      await runtime.checkModel(model);
      const stream = await runtime.streamSimple(model, {
        messages: [{ role: "user", content: "test", timestamp: 1 }],
        tools: [
          { name: "read", description: "Read fixture", parameters: { type: "object" } },
          { name: "codemode", description: "Run fixture script", parameters: { type: "object" } },
        ],
      });
      const events: string[] = [];
      for await (const event of stream) events.push(event.type);
      const result = await stream.result();
      expect(result.stopReason).toBe("stop");
      expect(result.content).toContainEqual({
        type: "text",
        text: "OK",
        ...(result.content[0]?.type === "text" && result.content[0].textSignature
          ? { textSignature: result.content[0].textSignature }
          : {}),
      });
      expect(events).toContain("text_delta");
      expect(events.at(-1)).toBe("done");
    }
    expect(requests).toEqual([
      { path: "/responses/v1/responses", key: "Bearer responses-test-key", model: "same-model" },
      { path: "/anthropic/v1/messages", key: "anthropic-test-key", model: "same-model" },
    ]);
  } finally {
    await server.stop(true);
  }
});

test("custom openai identity keeps its gateway and sends extended effort levels without clamping", async () => {
  const { createProviderRuntime } = await import("./model-runtime");
  const requests: { path: string; auth: string | null; model: string; effort?: string }[] = [];
  const server = await serveTest({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const body = await request.json();
      if (body.tools) {
        expect(
          body.tools.map((tool: { function: { name: string } }) => tool.function.name),
        ).toEqual(["read", "codemode"]);
      }
      requests.push({
        path: new URL(request.url).pathname,
        auth: request.headers.get("authorization"),
        model: body.model,
        effort: body.reasoning_effort,
      });
      return new Response(
        'data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"OK"},"finish_reason":null}]}\n\ndata: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  });
  try {
    const runtime = createProviderRuntime({
      id: "openai",
      name: "Gateway",
      kind: "custom",
      baseUrl: new URL("/gateway/v1", server.url).href,
      api: "openai-completions",
      authentication: "none",
      models: [{ id: "gpt-5.5", name: "GPT-5.5" }, { id: "gpt-6-astra" }],
    });
    expect(runtime.getModels().map((model) => model.id)).toEqual(["gpt-5.5", "gpt-6-astra"]);
    const model = runtime.getModel("openai", "gpt-5.5")!;
    expect(model.api).toBe("openai-completions");
    await runtime.checkModel(model);
    const stream = await runtime.streamSimple(model, {
      messages: [{ role: "user", content: "Test", timestamp: 1 }],
      tools: [
        { name: "read", description: "Read fixture", parameters: { type: "object" } },
        { name: "codemode", description: "Run fixture script", parameters: { type: "object" } },
      ],
    });
    expect((await stream.result()).stopReason).toBe("stop");
    for (const [id, reasoning] of [
      ["gpt-5.5", "xhigh"],
      ["gpt-6-astra", "max"],
    ] as const) {
      const extended = await runtime.streamSimple(
        runtime.getModel("openai", id)!,
        {
          messages: [{ role: "user", content: "Test", timestamp: 1 }],
        },
        { reasoning },
      );
      expect((await extended.result()).stopReason).toBe("stop");
    }
    expect(requests).toEqual([
      {
        path: "/gateway/v1/chat/completions",
        auth: "Bearer local-placeholder",
        model: "gpt-5.5",
        effort: undefined,
      },
      {
        path: "/gateway/v1/chat/completions",
        auth: "Bearer local-placeholder",
        model: "gpt-5.5",
        effort: "xhigh",
      },
      {
        path: "/gateway/v1/chat/completions",
        auth: "Bearer local-placeholder",
        model: "gpt-6-astra",
        effort: "max",
      },
    ]);
  } finally {
    await server.stop(true);
  }
});

test("custom provider efforts inherit exact catalog mappings while preserving custom configuration", () => {
  const config = {
    id: "openai",
    kind: "custom" as const,
    name: "Gateway",
    baseUrl: "https://example.com/v1",
    api: "openai-responses",
    authentication: "none" as const,
    models: [
      { id: "gpt-5.5", name: "Renamed", contextWindow: 8192, maxTokens: 2048 },
      { id: "gpt-6-astra" },
      { id: "unknown-model" },
    ],
  };
  const runtime = createProviderRuntime(config);
  const model = runtime.getModel("openai", "gpt-5.5")!;
  expect(model).toMatchObject({
    name: "Renamed",
    baseUrl: config.baseUrl,
    api: config.api,
    contextWindow: 8192,
    maxTokens: 2048,
    input: ["text", "image"],
  });
  expect(getModelEfforts(model)).toEqual(["default", "off", "low", "medium", "high", "xhigh"]);
  expect(getModelEfforts(runtime.getModel("openai", "gpt-6-astra")!)).toEqual([
    "default",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  const standard: ReturnType<typeof getModelEfforts> = [
    "default",
    "off",
    "minimal",
    "low",
    "medium",
    "high",
  ];
  expect(getModelEfforts(runtime.getModel("openai", "unknown-model")!)).toEqual(standard);
  const unrelated = createProviderRuntime({ ...config, id: "example-gateway" });
  expect(getModelEfforts(unrelated.getModel("example-gateway", "gpt-5.5")!)).toEqual(standard);
  const disabled = createProviderRuntime({
    ...config,
    models: [{ id: "gpt-5.5", reasoning: false }],
  });
  expect(getModelEfforts(disabled.getModel("openai", "gpt-5.5")!)).toEqual([]);
  const anthropic = createProviderRuntime({
    ...config,
    id: "anthropic",
    api: "anthropic-messages",
    models: [{ id: "claude-opus-4-6" }],
  });
  expect(getModelEfforts(anthropic.getModel("anthropic", "claude-opus-4-6")!)).toContain("max");
  model.thinkingLevelMap!.xhigh = null;
  expect(getModelEfforts(createProviderRuntime(config).getModel("openai", "gpt-5.5")!)).toContain(
    "xhigh",
  );
});

test("effort choices follow native model capabilities rather than a fixed UI list", async () => {
  const { getModelEfforts } = await import("./model-runtime");
  const runtime = createModelRuntime({ baseUrl: "" });
  const model = runtime.getModel("openai", "gpt-5.5")!;
  expect(getModelEfforts(model)).toContain("high");
  expect(getModelEfforts({ ...model, reasoning: false })).toEqual([]);
  expect(
    getModelEfforts({
      ...model,
      thinkingLevelMap: { off: null, minimal: null, xhigh: "xhigh", max: null },
    }),
  ).toEqual(["default", "low", "medium", "high", "xhigh"]);
});

const serveTest = async (options: {
  hostname: string;
  port: number;
  fetch(request: Request): Response | Promise<Response>;
}) => {
  const server = createServer(getRequestListener(options.fetch));
  server.listen(options.port, options.hostname);
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  return {
    url: new URL("http://127.0.0.1:" + address.port + "/"),
    stop: async (_force?: boolean) =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
};

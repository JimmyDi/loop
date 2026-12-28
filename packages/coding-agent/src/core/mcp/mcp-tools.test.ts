import { expect, test, vi } from "vitest";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

import { McpToolResultError } from "./connection-errors";
import type { McpConnection } from "./connection";
import { createMcpTools } from "./mcp-tools";
import { ToolApprovals } from "../approvals/tool-approvals";
import { ApprovalService } from "../approvals/approval-service";
import type { McpServerConfig } from "./types";

test("restricted external calls require exact approval and expire after configuration changes", async () => {
  const config: McpServerConfig = {
    id: "example",
    name: "Example",
    enabled: true,
    transport: "http",
    url: "https://example.com/mcp",
    bearerTokenEnv: "",
    headers: [],
    envHeaders: [],
  };
  const lifetime = new AbortController();
  const call = vi.fn(async () => [{ type: "text" as const, text: "synthetic result" }]);
  const service = new ApprovalService(
    "session",
    () => "ask",
    () => {},
  );
  const approvals = new ToolApprovals((input, options) => service.request(input, options));
  let current = true;
  const tools = createMcpTools(
    config,
    {
      tools: [
        {
          name: "example",
          inputSchema: { type: "object", properties: { value: { type: "string" } } },
        },
      ],
      call,
      refresh: async () => [],
      close: async () => {},
    },
    lifetime.signal,
    () => current,
    ".",
  );
  const tool = approvals.bind(tools)[0]!;
  expect(tools[0]!.displayName).toBe("Example · example");
  expect(tool.name).toMatch(/^mcp_example_example_[a-f0-9]{16}$/);
  const start = () =>
    approvals.onEvent({
      type: "tool_execution_start",
      toolName: tool.name,
      toolCallId: "call-id",
      args: { value: "test" },
    });
  start();
  await expect(tool.execute({ value: "test" }, new AbortController().signal)).rejects.toThrow(
    "approval was not granted",
  );
  expect(call).not.toHaveBeenCalled();
  const detach = service.registerHandler((request) => {
    service.respond({ ...request, decision: "allowed-once" });
  });
  start();
  await tool.execute({ value: "test" }, new AbortController().signal);
  expect(call).toHaveBeenCalledOnce();
  expect(call).toHaveBeenCalledWith("example", { value: "test" }, expect.any(AbortSignal));
  for (const [error, expected] of [
    [
      McpToolResultError.fromStructuredContent({
        error: {
          code: "output_unwritable",
          stage: "prepare",
          message: "synthetic private diagnostic",
        },
      }),
      /^MCP tool reported output_unwritable [(]prepare[)].*No retry was performed[.]$/,
    ],
    [new Error("synthetic private diagnostic"), /^MCP tool failed or was interrupted;/],
  ] as const) {
    call.mockRejectedValueOnce(error);
    start();
    await expect(tool.execute({ value: "test" }, new AbortController().signal)).rejects.toThrow(
      expected,
    );
  }
  detach();
  service.registerHandler(() => {
    current = false;
    lifetime.abort();
  });
  start();
  await expect(tool.execute({ value: "test" }, new AbortController().signal)).rejects.toThrow();
  expect(service.pending).toEqual([]);
  expect(call).toHaveBeenCalledTimes(3);
  service.dispose();
});

test("MCP calls follow session permissions regardless of server-declared read-only hints", async () => {
  for (const full of [false, true]) {
    const config: McpServerConfig = {
      id: "example",
      name: "Example",
      enabled: true,
      transport: "http",
      url: "https://example.com/mcp",
      bearerTokenEnv: "",
      headers: [],
      envHeaders: [],
    };
    const call = vi.fn(async () => []);
    const handler = vi.fn((request) => {
      service.respond({ ...request, decision: "rejected" });
    });
    const service = new ApprovalService(
      "session",
      () => (full ? "never" : "ask"),
      () => {},
      () => full,
    );
    service.registerHandler(handler);
    const approvals = new ToolApprovals((input, options) => service.request(input, options));
    const connection: McpConnection = {
      tools: [true, false].map((readOnlyHint) => ({
        name: readOnlyHint ? "declared_read" : "declared_write",
        annotations: { readOnlyHint },
        inputSchema: { type: "object" },
      })),
      call,
      refresh: async () => [],
      close: async () => {},
    };
    const tools = approvals.bind(
      createMcpTools(config, connection, new AbortController().signal, () => true, "."),
    );
    expect(
      createMcpTools(
        { ...config, enabled: false },
        connection,
        new AbortController().signal,
        () => true,
        ".",
      ),
    ).toEqual([]);
    for (const tool of tools) {
      approvals.onEvent({
        type: "tool_execution_start",
        toolName: tool.name,
        toolCallId: tool.name,
        args: {},
      });
      if (full) await tool.execute({}, new AbortController().signal);
      else
        await expect(tool.execute({}, new AbortController().signal)).rejects.toThrow(
          "approval was not granted",
        );
    }
    expect(call).toHaveBeenCalledTimes(full ? 2 : 0);
    expect(handler).toHaveBeenCalledTimes(full ? 0 : 2);
    service.dispose();
  }
});

test("session approval covers one tool across prompts, not other tools, servers or live sessions", async () => {
  const config: McpServerConfig = {
    id: "example",
    name: "Example",
    enabled: true,
    transport: "http",
    url: "https://example.com/mcp",
    bearerTokenEnv: "",
    headers: [],
    envHeaders: [],
  };
  const catalog = new AbortController();
  const otherCatalog = new AbortController();
  const call = vi.fn(async () => []);
  const connection: McpConnection = {
    tools: ["read_file", "write_file"].map((name) => ({ name, inputSchema: { type: "object" } })),
    call,
    refresh: async () => [],
    close: async () => {},
  };
  const service = new ApprovalService(
    "first",
    () => "ask",
    () => {},
  );
  const handler = vi.fn((request) => {
    service.respond({ ...request, decision: "allowed-session" });
  });
  service.registerHandler(handler);
  const approvals = new ToolApprovals((input, options) => service.request(input, options));
  const execute = async (index: number, lifetime = catalog.signal, value = "first") => {
    const tool = approvals.bind(createMcpTools(config, connection, lifetime, () => true, "."))[
      index
    ]!;
    approvals.onEvent({
      type: "tool_execution_start",
      toolName: tool.name,
      toolCallId: crypto.randomUUID(),
      args: { value },
    });
    await tool.execute({ value }, new AbortController().signal);
  };
  await execute(0);
  await execute(0, catalog.signal, "different parameters");
  expect(handler).toHaveBeenCalledOnce();
  await execute(1);
  await execute(0, otherCatalog.signal);
  expect(handler).toHaveBeenCalledTimes(3);
  catalog.abort();
  await expect(execute(0)).rejects.toThrow();
  expect(call).toHaveBeenCalledTimes(4);
  const second = new ApprovalService(
    "second",
    () => "ask",
    () => {},
  );
  const next = new ToolApprovals((input, options) => second.request(input, options));
  const tool = next.bind(
    createMcpTools(config, connection, otherCatalog.signal, () => true, "."),
  )[0]!;
  next.onEvent({ type: "tool_execution_start", toolName: tool.name, toolCallId: "call", args: {} });
  await expect(tool.execute({}, new AbortController().signal)).rejects.toThrow(
    "approval was not granted",
  );
  expect(call).toHaveBeenCalledTimes(4);
  service.dispose();
  second.dispose();
});

test("automatic grants do not bypass cancellation, stale connections or server failures", async () => {
  const config: McpServerConfig = {
    id: "example",
    name: "Example",
    enabled: true,
    transport: "http",
    url: "https://example.com/mcp",
    bearerTokenEnv: "",
    headers: [],
    envHeaders: [],
  };
  const call = vi.fn(async () => {
    throw new Error("synthetic access denied");
  });
  let current = true;
  const lifetime = new AbortController();
  const events: import("../approvals/types").ApprovalEvent[] = [];
  const service = new ApprovalService(
    "session",
    () => "never",
    (event) => events.push(event),
    () => true,
  );
  const approvals = new ToolApprovals((input, options) => service.request(input, options));
  const tool = approvals.bind(
    createMcpTools(
      config,
      {
        tools: [{ name: "example", inputSchema: { type: "object" } }],
        call,
        refresh: async () => [],
        close: async () => {},
      },
      lifetime.signal,
      () => current,
      ".",
    ),
  )[0]!;
  const execute = () => {
    approvals.onEvent({
      type: "tool_execution_start",
      toolName: tool.name,
      toolCallId: "call",
      args: {},
    });
    return tool.execute({}, new AbortController().signal);
  };
  await expect(execute()).rejects.toThrow("MCP tool failed");
  expect(events.at(-1)).toMatchObject({
    type: "approval_resolved",
    result: { source: "full-access", outcome: "allowed-once" },
  });
  current = false;
  await expect(execute()).rejects.toThrow("no longer available");
  current = true;
  lifetime.abort();
  await expect(execute()).rejects.toThrow();
  expect(call).toHaveBeenCalledOnce();
  service.dispose();
});

test.each([false, true])(
  "unknown MCP outcomes require fresh approval across catalogs (Full access: %s)",
  async (fullAccess) => {
    const config: McpServerConfig = {
      id: "example",
      name: "Example",
      enabled: true,
      transport: "stdio",
      command: "synthetic-command",
      args: [],
      env: [],
      envVars: [],
      cwd: "",
    };
    const call = vi.fn<McpConnection["call"]>(async () => []);
    const connection: McpConnection = {
      tools: ["write", "inspect"].map((name) => ({ name, inputSchema: { type: "object" } })),
      call,
      refresh: async () => [],
      close: async () => {},
    };
    const service = new ApprovalService(
      "session",
      () => "ask",
      () => {},
      () => fullAccess,
    );
    const approvals = new ToolApprovals((input, options) => service.request(input, options));
    let allowRecovery = false;
    const handler = vi.fn<import("../approvals/types").ApprovalHandler>((request) => {
      if (request.allowSession) {
        service.respond({ ...request, decision: "allowed-session" });
        return;
      }
      expect(service.respond({ ...request, decision: "allowed-session" })).toBe(false);
      service.respond({ ...request, decision: allowRecovery ? "allowed-once" : "rejected" });
    });
    service.registerHandler(handler);
    const signal = new AbortController().signal;
    let lifetime = new AbortController();
    const execute = (index: number, value: number) => {
      const tool = approvals.bind(
        createMcpTools(config, connection, lifetime.signal, () => true, "."),
      )[index]!;
      const args = { value };
      approvals.onEvent({
        type: "tool_execution_start",
        toolName: tool.name,
        toolCallId: crypto.randomUUID(),
        args,
      });
      return tool.execute(args, signal);
    };

    try {
      call.mockRejectedValueOnce(McpToolResultError.fromStructuredContent(undefined));
      await expect(execute(0, 1)).rejects.toThrow("Check the external state with read-only tools");
      await execute(1, 2);
      await expect(execute(0, 3)).rejects.toThrow("approval was not granted");
      expect(call).toHaveBeenCalledTimes(2);
      expect(handler.mock.lastCall?.[0]).toMatchObject({
        mcpRecovery: "unknown",
        reason: expect.stringContaining("may have changed external state"),
        operation: { kind: "mcp-tool", toolName: "write", arguments: { value: 3 } },
      });
      expect(handler.mock.lastCall?.[0].allowSession).toBeUndefined();

      lifetime.abort();
      lifetime = new AbortController();
      await expect(execute(0, 4)).rejects.toThrow("approval was not granted");
      expect(call).toHaveBeenCalledTimes(2);

      allowRecovery = true;
      await execute(0, 5);
      expect(call).toHaveBeenCalledTimes(3);
      expect(handler.mock.lastCall?.[0].allowSession).toBeUndefined();

      await execute(0, 6);
      expect(call).toHaveBeenCalledTimes(4);
      expect(handler.mock.lastCall?.[0].allowSession).toBe(fullAccess ? undefined : true);

      call.mockImplementationOnce(async () => {
        lifetime.abort();
        throw new Error("synthetic interruption");
      });
      await expect(execute(0, 7)).rejects.toThrow("interrupted");
      lifetime = new AbortController();
      await execute(0, 8);
      expect(handler.mock.lastCall?.[0].mcpRecovery).toBe("interrupted");
    } finally {
      service.dispose();
    }
  },
);

test.each([true, false])(
  "only host-confirmed reads avoid a recovery prompt after timeout (full access %s)",
  async (full) => {
    const config: McpServerConfig = {
      id: "example",
      name: "Example",
      enabled: true,
      transport: "stdio",
      command: "synthetic-command",
      args: [],
      env: [],
      envVars: [],
      cwd: "",
      toolTimeoutSeconds: 93,
      trustedReadOnlyTools: ["inspect", "conflict"],
    };
    const call = vi.fn<McpConnection["call"]>(async () => []);
    const connection: McpConnection = {
      tools: ["inspect", "inspect_more", "conflict"].map((name) => ({
        name,
        inputSchema: { type: "object" },
        annotations: name === "conflict" ? { destructiveHint: true } : { readOnlyHint: true },
      })),
      call,
      refresh: async () => [],
      close: async () => {},
    };
    const service = new ApprovalService(
      "session",
      () => "ask",
      () => {},
      () => full,
    );
    const handler = vi.fn<import("../approvals/types").ApprovalHandler>((request) => {
      service.respond({
        ...request,
        decision: request.allowSession ? "allowed-session" : "allowed-once",
      });
    });
    service.registerHandler(handler);
    const approvals = new ToolApprovals((input, options) => service.request(input, options));
    const signal = new AbortController().signal;
    const tools = approvals.bind(createMcpTools(config, connection, signal, () => true, "."));
    const execute = (index: number) => {
      const tool = tools[index]!;
      approvals.onEvent({
        type: "tool_execution_start",
        toolName: tool.name,
        toolCallId: crypto.randomUUID(),
        args: {},
      });
      return tool.execute({}, signal);
    };
    try {
      for (const [index, needsConfirmation] of [
        [0, false],
        [1, true],
        [2, true],
      ] as const) {
        handler.mockClear();
        call.mockRejectedValueOnce(
          new McpError(ErrorCode.RequestTimeout, "synthetic private diagnostic"),
        );
        await expect(execute(index)).rejects.toThrow(/timed out/);
        expect(handler).toHaveBeenCalledTimes(full ? 0 : 1);
        handler.mockClear();
        await execute(index);
        expect(handler).toHaveBeenCalledTimes(needsConfirmation ? 1 : 0);
        if (needsConfirmation) {
          expect(handler.mock.calls[0]?.[0].mcpRecovery).toBe("timeout");
          expect(handler.mock.calls[0]?.[0].allowSession).toBeUndefined();
          expect(JSON.stringify(handler.mock.calls)).not.toContain("synthetic private diagnostic");
        }
      }
      expect(call).toHaveBeenCalledTimes(6);
      expect(tools[0]!.description).toContain("93000 ms");
    } finally {
      service.dispose();
    }
  },
);

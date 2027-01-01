import type { AgentTool } from "@loop/agent";
import { expect, test, vi } from "vitest";

import { estimateTextTokens } from "../context-budget";
import { ToolApprovals } from "../approvals/tool-approvals";
import { ApprovalService } from "../approvals/approval-service";
import type { ApprovalRequest } from "../approvals/types";
import { McpToolResultError } from "../mcp/connection-errors";
import { createMcpTools } from "../mcp/mcp-tools";
import { createCodemodeTool } from "./tool";

const run = (
  tools: AgentTool[],
  code: string,
  signal = new AbortController().signal,
  mcp = true,
) => {
  const bridge = new ToolApprovals(async () => {
    throw new Error("Unexpected approval");
  });
  bridge.onEvent({
    type: "tool_execution_start",
    toolCallId: "script",
    toolName: "codemode",
    args: { code },
  });
  const tool = bridge.bind([
    createCodemodeTool(
      tools,
      mcp ? [{ id: "fixture", name: "Fixture", toolNames: tools.map((tool) => tool.name) }] : [],
    ),
  ])[0]!;
  return tool.execute({ code }, signal);
};

test("discovers schemas and invokes MCP tools sequentially while returning selected output only", async () => {
  let active = 0;
  const call = vi.fn(async () => {
    expect(active++).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active--;
    return [
      {
        type: "text" as const,
        text: JSON.stringify({ title: "selected", extra: "large unused output".repeat(100) }),
      },
    ];
  });
  const tool: AgentTool = {
    name: "mcp_fixture_read",
    description: "Read fixture data",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    execute: call,
  };
  const content = await run(
    [tool],
    `
    const matches = await searchTools("read", {namespace: "fixture"});
    const schema = await describeTool(matches[0].name);
    text(schema.parameters.required);
    const results = await Promise.all([tools[matches[0].name]({path: "one"}), tools[matches[0].name]({path: "two"})]);
    text(results.map(result => JSON.parse(result.content[0].text).title));
  `,
  );
  expect(call).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(content)).toContain("selected");
  expect(JSON.stringify(content)).not.toContain("large unused output");
});

test.each(['describeNamespace("fixture")', 'searchTools("read", { namespace: "fixture" })'])(
  "allows discovery results to be stored in a local tools variable with %s",
  async (discovery) => {
    const execute = vi.fn(() => []);
    const result = await run(
      [
        {
          name: "mcp_fixture_read",
          description: "Read fixture data",
          parameters: { type: "object" },
          execute,
        },
      ],
      `const tools = await ${discovery}; return text(tools);`,
    );
    expect(JSON.stringify(result)).toContain("mcp_fixture_read");
    expect(execute).not.toHaveBeenCalled();
  },
);

test("a namespace preview fits alongside a large browser definition and short tool labels", async () => {
  const execute = vi.fn(() => []);
  const browser = {
    name: "browser",
    description: "b".repeat(8400),
    parameters: { type: "object", description: "p".repeat(7300) },
    execute,
  };
  const searches = Array.from({ length: 4 }, (_, index) => ({
    name: "search_" + index,
    description: "s".repeat(5200),
    parameters: { type: "object" },
    execute,
  }));
  const content = await run(
    [browser, ...searches],
    `const searchNs = (await describeNamespace("fixture")).filter(t => t.name.startsWith("search_"));
    const browserDesc = await describeTool("browser");
    const allNames = ALL_TOOLS.map(t => ({ name: t.name, desc: t.description.slice(0, 120) }));
    return {searchNs, browserDesc, allNames};`,
  );
  const block = content[0];
  if (block?.type !== "text") throw new Error("Missing discovery result");
  expect(block.text).toMatch(/^Script completed\.\n/);
  const result = JSON.parse(block.text.slice(block.text.indexOf("\n") + 1));
  expect(result.searchNs).toHaveLength(4);
  expect(result.browserDesc).toMatchObject({
    description: browser.description,
    parameters: browser.parameters,
  });
  expect(result.allNames).toHaveLength(5);
  expect(execute).not.toHaveBeenCalled();
});

test("oversized discovery gives a concrete paging example without returning partial data", async () => {
  const tool = {
    name: "large",
    description: "private-marker" + "x".repeat(22000),
    parameters: {},
    execute: () => [],
  };
  const result = run([tool], 'return await describeTool("large");');
  await expect(result).rejects.toThrow(
    /Script overflow[\s\S]*searchTools[\s\S]*offset[\s\S]*describeTool/,
  );
  await expect(result).rejects.not.toThrow("private-marker");
});

test("built-in visual results can be emitted as images while text still resolves to a string", async () => {
  const screenshot = { type: "image" as const, mimeType: "image/jpeg", data: "/9j/2Q==" };
  const tool: AgentTool = {
    name: "browser",
    description: "Inspect the browser fixture",
    parameters: { type: "object", properties: { action: { type: "string" } } },
    execute: ({ action }) =>
      action === "screenshot" ? [screenshot] : [{ type: "text", text: "page state" }],
  };
  const result = await run(
    [tool],
    'const result = await tools.browser({action:"screenshot"}); image(result.content[0]); text(await tools.browser({action:"snapshot"}));',
    undefined,
    false,
  );
  expect(result).toContainEqual(screenshot);
  expect(result[0]).toMatchObject({ text: expect.stringContaining("page state") });
});

test("nested invalid arguments do not dispatch and failures preserve partial output", async () => {
  const call = vi.fn(() => []);
  await expect(
    run(
      [
        {
          name: "example",
          description: "Example",
          parameters: {
            type: "object",
            properties: { path: { type: "string" } },
            required: ["path"],
          },
          execute: call,
        },
      ],
      'text("before failure"); await tools.example({});',
    ),
  ).rejects.toThrow(/before failure[\s\S]*path: string/);
  expect(call).not.toHaveBeenCalled();
});

test("sandbox has no host globals, modules or network and terminates infinite loops", async () => {
  const result = await run(
    [],
    "text([typeof process, typeof require, typeof fetch, typeof setTimeout]);",
  );
  expect(JSON.stringify(result)).toContain("undefined");
  await expect(run([], '// @options: {"timeout_ms": 100}\nwhile(true) {}')).rejects.toThrow(
    "timeout",
  );
  const after = await run([], 'return "fresh worker";');
  expect(JSON.stringify(after)).toContain("fresh worker");
});

test("cancellation ends a pending nested call and unawaited calls receive an aborted signal", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const tool: AgentTool = {
    name: "pending",
    description: "Pending",
    parameters: { type: "object" },
    execute: async (_args, signal) => {
      started.resolve(signal);
      return new Promise(() => {});
    },
  };
  const controller = new AbortController();
  const execution = run([tool], "await tools.pending({});", controller.signal);
  const nestedSignal = await started.promise;
  controller.abort(new Error("Cancelled fixture"));
  await expect(execution).rejects.toThrow("Cancelled fixture");
  expect(nestedSignal.aborted).toBe(true);
  const abandoned = Promise.withResolvers<AbortSignal>();
  await run(
    [
      {
        ...tool,
        execute: async (_args, signal) => {
          abandoned.resolve(signal);
          return new Promise(() => {});
        },
      },
    ],
    'tools.pending({}); return "finished";',
  );
  expect((await abandoned.promise).aborted).toBe(true);
});

test("script call and output limits prevent runaway tool batches and oversized model results", async () => {
  const call = vi.fn(() => []);
  await expect(
    run(
      [{ name: "example", description: "Example", parameters: { type: "object" }, execute: call }],
      "for(let i=0;i<65;i++) await tools.example({});",
    ),
  ).rejects.toThrow("64-call limit");
  expect(call).toHaveBeenCalledTimes(64);
  await expect(run([], 'text("长".repeat(20000));')).rejects.toThrow("Script overflow");
  const content = await run([], '// @options: {"strict_output": false}\ntext("长".repeat(20000));');
  expect(Buffer.byteLength(JSON.stringify(content))).toBeLessThan(21 * 1024);
  expect(JSON.stringify(content)).toContain("TRUNCATED output");
  await expect(run([], '// @options: {"timeout_ms": 720000}\ntext("ready");')).resolves.toEqual([
    { type: "text", text: "Script completed.\nready" },
  ]);
  await expect(run([], '// @options: {"timeout_ms": 3600001}\nreturn 1;')).rejects.toThrow(
    "60 minutes",
  );
});

test("nested MCP approval binds each tool, reuses only exact grants and rejects revoked catalogs", async () => {
  const lifetime = new AbortController();
  const dispatch = vi.fn(async () => [{ type: "text" as const, text: "synthetic result" }]);
  const tools = createMcpTools(
    {
      id: "fixture",
      name: "Fixture",
      enabled: true,
      transport: "stdio",
      command: "synthetic-command",
      args: [],
      env: [],
      envVars: [],
      cwd: "",
    },
    {
      tools: ["read", "write"].map((name) => ({
        name,
        inputSchema: {
          type: "object",
          properties: { value: { type: "string" } },
          required: ["value"],
        },
      })),
      call: dispatch,
      refresh: async () => [],
      close: async () => {},
    },
    lifetime.signal,
    () => !lifetime.signal.aborted,
    ".",
  );
  const received: ApprovalRequest[] = [];
  const approvals = new ApprovalService(
    "fixture-session",
    () => "ask",
    () => {},
  );
  approvals.registerHandler((request) => {
    received.push(structuredClone(request));
    approvals.respond({
      ...request,
      decision:
        request.allowSession &&
        request.operation?.kind === "mcp-tool" &&
        request.operation.toolName === "read"
          ? "allowed-session"
          : "rejected",
    });
  });
  const bridge = new ToolApprovals((input, options) => approvals.request(input, options));
  const execute = async (id: string, code: string) => {
    bridge.onEvent({
      type: "tool_execution_start",
      toolName: "codemode",
      toolCallId: id,
      args: { code },
    });
    return bridge
      .bind([
        createCodemodeTool(tools, [
          { id: "fixture", name: "Fixture", toolNames: tools.map((tool) => tool.name) },
        ]),
      ])[0]!
      .execute({ code }, new AbortController().signal);
  };
  try {
    await execute(
      "first",
      'const found = await describeNamespace("fixture"); const read = found.find(row => row.description.includes("Tool: read.")); text(await tools[read.name]({value: "one"})); text(await tools[read.name]({value: "two"}));',
    );
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      toolCallId: "first/1",
      toolName: tools[0]!.name,
      allowSession: true,
      operation: { kind: "mcp-tool", toolName: "read", arguments: { value: "one" } },
    });
    await execute(
      "second",
      'text(await tools[ALL_TOOLS.find(row => row.description.includes("Tool: read.")).name]({value: "three"}));',
    );
    expect(received).toHaveLength(1);
    expect(dispatch).toHaveBeenCalledTimes(3);
    await expect(
      execute(
        "denied",
        'await tools[ALL_TOOLS.find(row => row.description.includes("Tool: write.")).name]({value: "blocked"});',
      ),
    ).rejects.toThrow("approval was not granted");
    expect(received[1]).toMatchObject({
      toolCallId: "denied/1",
      toolName: tools[1]!.name,
      operation: { arguments: { value: "blocked" } },
    });
    expect(dispatch).toHaveBeenCalledTimes(3);

    dispatch.mockRejectedValueOnce(new Error("Synthetic transport interruption"));
    const recovered = await execute(
      "recovery",
      'const tool = tools[ALL_TOOLS.find(row => row.description.includes("Tool: read.")).name]; try { await tool({value: "interrupted"}); } catch {} await tool({value: "changed"});',
    );
    expect(JSON.stringify(recovered)).toContain("Unknown MCP outcome");
    expect(received).toHaveLength(2);
    expect(dispatch).toHaveBeenLastCalledWith(
      "read",
      { value: "changed" },
      expect.any(AbortSignal),
    );
    expect(dispatch).toHaveBeenCalledTimes(5);

    lifetime.abort();
    await expect(
      execute("revoked", 'await tools[ALL_TOOLS[0].name]({value: "stale"});'),
    ).rejects.toThrow();
    expect(dispatch).toHaveBeenCalledTimes(5);
  } finally {
    approvals.dispose();
  }
});

test("partial effects are reported without replaying completed calls on script failure", async () => {
  const dispatch = vi.fn(() => [{ type: "text" as const, text: "effect completed" }]);
  await expect(
    run(
      [
        {
          name: "effect",
          description: "Effect",
          parameters: { type: "object" },
          execute: dispatch,
        },
      ],
      'text((await tools.effect({})).content); throw new Error("later failure");',
    ),
  ).rejects.toThrow("not rolled back");
  expect(dispatch).toHaveBeenCalledOnce();
});

test("catching a call-limit failure cannot keep a script running", async () => {
  const dispatch = vi.fn(() => []);
  await expect(
    run(
      [
        {
          name: "fixture",
          description: "Fixture",
          parameters: { type: "object" },
          execute: dispatch,
        },
      ],
      "while (true) { try { await tools.fixture({}); } catch {} }",
    ),
  ).rejects.toThrow("64-call limit");
  expect(dispatch).toHaveBeenCalledTimes(64);
});

test("overflow rejects by default while preserving completed call status and allows explicit strict_output: false previews", async () => {
  const execute = vi.fn(() => []);
  await expect(
    run(
      [{ name: "example", description: "Example", parameters: {}, execute }],
      '// @options: {"max_output_tokens":10}\nawait tools.example({}); return "x".repeat(500);',
    ),
  ).rejects.toThrow(/Script overflow[\s\S]*example \(ok\)[\s\S]*not rolled back/);
  expect(execute).toHaveBeenCalledTimes(1);
  const preview = await run(
    [{ name: "example", description: "Example", parameters: {}, execute }],
    '// @options: {"strict_output":false,"max_output_tokens":100}\nawait tools.example({}); return "x".repeat(500);',
  );
  expect(JSON.stringify(preview)).toContain("TRUNCATED output");
  expect(execute).toHaveBeenCalledTimes(2);
  await expect(run([], '// @options: {"strict_output":"yes"}\nreturn 1;')).rejects.toThrow(
    "must be boolean",
  );
});

test("preserves empty arrays and offers namespace and typo guidance", async () => {
  const tools = ["readFile", "writeFile", "listFiles", "archive"].map((name) => ({
    name,
    description: name,
    parameters: {},
    execute: () => [],
  }));
  const result = await run(tools, 'return await searchTools("unrelated");');
  expect(result[0]).toMatchObject({ text: "Script completed.\n[]" });
  expect(result[1]).toMatchObject({ text: expect.stringContaining("Namespaces: fixture") });
  const end = await run(tools, 'return await searchTools("", {offset: 4});');
  expect(end).toEqual([{ type: "text", text: "Script completed.\n[]" }]);
  await expect(run(tools, "await tools.raedFile({});")).rejects.toThrow("Closest tools: readFile");
  await expect(run(tools, 'await describeTool("readFiel");')).rejects.toThrow(
    "Closest tools: readFile",
  );
});

test("filtered multi-step scripts preserve fixture facts with under 20% of raw estimated tokens", async () => {
  const rows = Array.from({ length: 100 }, (_, id) => ({
    id,
    open: id % 3 === 0,
    notes: "synthetic details".repeat(8),
  }));
  const tools = ["listItems", "readItems"].map((name, index) => ({
    name,
    description: name,
    parameters: { type: "object" },
    execute: () => [
      { type: "text" as const, text: JSON.stringify(index ? rows : rows.map((row) => row.id)) },
    ],
  }));
  const raw = tools.map((tool) => tool.execute()[0]!.text);
  const baseline = JSON.parse(raw[1]!) as typeof rows;
  for (const [expression, expected] of [
    ["open.length", baseline.filter((row) => row.open).length],
    ["open.at(-1).id", baseline.findLast((row) => row.open)!.id],
    [
      "open.reduce((sum,row)=>sum+row.id,0)",
      baseline.reduce((n, row) => (row.open ? n + row.id : n), 0),
    ],
  ] as const) {
    const output = await run(
      tools,
      "const ids=JSON.parse(await tools.listItems({})); const rows=JSON.parse(await tools.readItems({ids})); const open=rows.filter(row=>row.open); return " +
        expression +
        ";",
      undefined,
      false,
    );
    expect(output[0]).toMatchObject({ text: "Script completed.\n" + expected });
    expect(estimateTextTokens(JSON.stringify(output))).toBeLessThan(
      0.2 * estimateTextTokens(raw.join("\n")),
    );
  }
});

test("a script cannot hide a lost reply or repeat the same operation before the model can check", async () => {
  const dispatch = vi.fn(async ({ key }: Record<string, unknown>) => {
    if (key === "one") throw McpToolResultError.unknown("Reply lost.");
    return [{ type: "text" as const, text: "independent" }];
  });
  const tool: AgentTool = {
    name: "fixture",
    description: "Synthetic tool",
    parameters: { type: "object" },
    execute: dispatch,
  };
  const result = await run(
    [tool],
    'for(const args of [{key:"one",v:1},{v:1,key:"one"},{key:"two"}]){try{text(await tools.fixture(args))}catch{}}',
  );
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(result)).toContain("independent");
  expect(JSON.stringify(result)).toContain("Check the external state");
});

test("lost replies survive scripts, verification uses the normal bridge and cannot unlock a write", async () => {
  const send = vi.fn(async () => {
    throw McpToolResultError.unknown("reply lost");
  });
  const sent = vi.fn(async () => [{ type: "text" as const, text: "pending" }]);
  const tools = [
    { name: "send", execute: send },
    { name: "sent", execute: sent },
  ].map((tool) => ({
    ...tool,
    description: "fixture",
    parameters: {
      type: "object" as const,
      required: ["key"],
      properties: { key: { type: "string" } },
    },
  }));
  const events: string[] = [];
  const bridge = new ToolApprovals(
    async () => {
      throw new Error("unexpected approval");
    },
    (event) => {
      if (event.type === "nested_tool.started") events.push(event.toolName);
    },
  );
  const script = bridge.bind([
    createCodemodeTool(tools, [{ id: "fixture", name: "Fixture", toolNames: ["send", "sent"] }]),
  ])[0]!;
  const execute = (code: string) => {
    bridge.onEvent({
      type: "tool_execution_start",
      toolName: "codemode",
      toolCallId: "script",
      args: { code },
    });
    return script.execute({ code }, new AbortController().signal);
  };
  const first = await execute('try{await tools.send({key:"one"})}catch{}');
  expect(JSON.stringify(first)).toContain("verifyMcp(1,");
  await expect(execute('await tools.send({key:"one"})')).rejects.toThrow("Duplicate MCP operation");
  await expect(execute('await verifyMcp(1,"send",{key:"two"})')).rejects.toThrow("different");
  await expect(execute('await verifyMcp(1,"sent",{})')).rejects.toThrow("Parameters for sent");
  const checked = await execute('text(await verifyMcp(1,"sent",{key:"one"}))');
  expect(JSON.stringify(checked)).toContain("pending");
  await expect(execute('await tools.send({key:"one"})')).rejects.toThrow("Duplicate MCP operation");
  expect(send).toHaveBeenCalledTimes(1);
  expect(events).toEqual(["send", "sent"]);
});

test.each([0, -1, 1.5, null, "2000"])("rejects an invalid MCP time estimate %j", async (value) => {
  const options = JSON.stringify({ mcp_call_budget_ms: value });
  await expect(run([], "// @options: " + options + "\nreturn 1;")).rejects.toThrow(
    "mcp_call_budget_ms must be a positive safe integer",
  );
});

test("MCP calls use measured duration and explicit budgets independently of argument names", async () => {
  let elapsed = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => elapsed);
  const call = vi.fn(async () => {
    elapsed += 50_000;
    return [{ type: "text" as const, text: "running" }];
  });
  const signal = new AbortController().signal;
  const tools = createMcpTools(
    {
      id: "fixture",
      name: "Fixture",
      enabled: true,
      transport: "stdio",
      command: "fixture",
      args: [],
      env: [],
      envVars: [],
      cwd: "",
    },
    {
      tools: [
        {
          name: "poll",
          inputSchema: {
            type: "object",
            properties: {
              cursor: { type: "string" },
              seconds: { type: "integer" },
              waitMs: { type: "integer" },
            },
          },
        },
      ],
      call,
      refresh: async () => [],
      close: async () => {},
    },
    signal,
    () => true,
    ".",
  );
  const name = tools[0]!.name;
  const service = new ApprovalService(
    "fixture",
    () => "ask",
    () => {},
    () => true,
  );
  const approve = vi.fn(() => {});
  const bridge = new ToolApprovals((input, options) => {
    approve();
    return service.request(input, options);
  });
  const script = bridge.bind([
    createCodemodeTool(tools, [{ id: "fixture", name: "Fixture", toolNames: [name] }]),
  ])[0]!;
  const execute = (body: string, minimumMs?: number) => {
    const options = { timeout_ms: 80_000, mcp_call_budget_ms: minimumMs, strict_output: true };
    const code = "// @options: " + JSON.stringify(options) + "\n" + body;
    bridge.onEvent({
      type: "tool_execution_start",
      toolName: "codemode",
      toolCallId: "script",
      args: { code },
    });
    return script.execute({ code }, signal);
  };
  const invoke = (args: string) => "await tools." + name + "(" + args + ")";
  const poll = invoke('{cursor:"fixture",seconds:50}');
  const reordered = invoke('{seconds:50,cursor:"fixture"}');
  try {
    await expect(execute('text("fixture");' + poll + ";" + reordered)).rejects.toThrow(
      /fixture[\s\S]*not dispatched[\s\S]*new script/,
    );
    expect(call).toHaveBeenCalledTimes(1);
    expect(approve).toHaveBeenCalledTimes(1);
    await expect(execute(poll, 60_000)).rejects.toThrow("MCP call deadline");
    expect(approve).toHaveBeenCalledTimes(1);
    approve.mockImplementationOnce(() => {
      elapsed += 40_000;
    });
    await expect(execute(poll, 50_000)).rejects.toThrow("not dispatched");
    expect(call).toHaveBeenCalledTimes(1);
    await expect(execute("return " + poll)).resolves.toMatchObject([
      { type: "text", text: expect.stringContaining("running") },
      { type: "text", text: "Nested calls: " + name + " (ok)" },
    ]);
    expect(call).toHaveBeenCalledTimes(2);
    await execute(invoke("{waitMs:90000}"));
    expect(call).toHaveBeenLastCalledWith("poll", { waitMs: 90_000 }, expect.any(AbortSignal));
    await expect(execute(invoke("{}") + ";" + invoke("{}"))).rejects.toThrow("not dispatched");
    expect(call).toHaveBeenCalledTimes(4);
    await execute(poll + ";" + invoke('{cursor:"other",seconds:50}'));
    expect(call).toHaveBeenCalledTimes(6);
  } finally {
    clock.mockRestore();
    service.dispose();
  }
});

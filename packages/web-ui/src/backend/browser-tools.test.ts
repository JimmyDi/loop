import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApprovalResult, PermissionTool } from "@loop/coding-agent";
import { expect, test, vi } from "vitest";

import type { BrowserHost } from "./browser-host";
import { browserObservationBudgetMs } from "./browser-observation";
import { createBrowserTool } from "./browser-tools";
import type { BrowserTransport } from "./browser-transport";

const target = { tab: "example", origin: "https://example.com", address: "https://example.com/" };
const ref = "a".repeat(36) + ":0";
const detail = { role: "input", name: "Search", destination: null, fillable: true };

const setup = (outcome: "allowed-once" | "rejected", select?: BrowserHost["select"]) => {
  const transport = vi.fn<BrowserTransport>(async ({ operation }) => {
    if (operation === "inspect") return target;
    if (operation === "describe") return detail;
    return { performed: operation };
  });
  const requestApproval = vi.fn<NonNullable<Parameters<PermissionTool["execute"]>[2]>["request"]>(
    async (operation, reason): Promise<ApprovalResult> => ({
      outcome,
      resolvedAt: 0,
      request: {
        operation,
        reason,
        toolName: "browser",
        toolCallId: "call",
        requestId: "approval",
        sessionId: "chat",
        policy: "ask",
        createdAt: 0,
        expiresAt: null,
      },
    }),
  );
  const tool = createBrowserTool(
    transport,
    () => ({
      sessionId: "chat",
      model: { input: ["text", "image"] },
      state: {
        messages: [],
        isRunning: true,
        hasPendingSave: false,
        outcome: "idle",
        listenerErrors: [],
      },
    }),
    select,
  );
  const execute: PermissionTool["execute"] = (args, signal) =>
    tool.execute(args, signal, { arguments: args, request: requestApproval });
  return { transport, requestApproval, tool: { ...tool, execute } };
};

test.each(["fill", "typeText"] as const)(
  "an authorized %s binds the inspected tab, page, and control",
  async (action) => {
    const { transport, requestApproval, tool } = setup("allowed-once");
    const signal = new AbortController().signal;
    await expect(tool.execute({ action, ref, value: "demo" }, signal)).resolves.toEqual([
      { type: "text", text: JSON.stringify({ performed: action }) },
    ]);
    expect(requestApproval).toHaveBeenCalledWith(
      {
        kind: "browser-use",
        action,
        origin: target.origin,
        arguments: { value: "demo" },
      },
      expect.any(String),
      signal,
      { timeoutMs: 120_000 },
    );
    expect(transport).toHaveBeenLastCalledWith(
      {
        sessionId: "chat",
        operation: action,
        expected: { ...target, ...detail },
        reference: ref,
        value: "demo",
      },
      signal,
    );
  },
);

test.each(["click", "hover", "scroll"] as const)(
  "selector find and %s retain approval and bind the target",
  async (action) => {
    const { transport, requestApproval, tool } = setup("allowed-once");
    const signal = new AbortController().signal;
    const locator = { selector: ".settings-toggle" };
    const selectorDetail = {
      role: "div",
      name: "",
      destination: null,
      fillable: false,
      ...locator,
    };
    transport.mockImplementation(async ({ operation }) => {
      if (operation === "inspect") return target;
      if (operation === "describe") return selectorDetail;
      if (operation === "find") return { controls: [{ ref, ...selectorDetail }] };
      return { performed: operation };
    });
    await tool.execute({ action: "find", locator }, signal);
    expect(transport).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: "find", locator, expected: target }),
      expect.any(AbortSignal),
    );
    await tool.execute({ action, ref }, signal);
    expect(requestApproval).toHaveBeenLastCalledWith(
      expect.objectContaining({ action, origin: target.origin }),
      expect.stringContaining(locator.selector),
      signal,
      expect.any(Object),
    );
    expect(transport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: action,
        reference: ref,
        expected: { ...target, ...selectorDetail },
      }),
      signal,
    );
    await expect(tool.execute({ action: "press", key: "Enter", ref }, signal)).rejects.toThrow(
      "Text input requires an editable target",
    );
    if (action === "scroll") {
      await expect(tool.execute({ action, ref, deltaY: 100 }, signal)).rejects.toThrow(
        "either deltaY",
      );
    }
  },
);

test.each([
  { action: "fill", value: "Example" },
  { action: "press", key: "#" },
])("allows $action on a selector reference for an editable control", async (args) => {
  const { transport, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  const selectorDetail = { ...detail, selector: ".editor" };
  transport.mockImplementation(async ({ operation }) => {
    if (operation === "inspect") return target;
    if (operation === "describe") return selectorDetail;
    return { performed: operation };
  });
  await tool.execute({ ...args, ref }, signal);
  expect(transport).toHaveBeenLastCalledWith(
    expect.objectContaining({
      reference: ref,
      operation: args.action,
      expected: { ...target, ...selectorDetail },
    }),
    signal,
  );
});

test("passes the explicit WebView requirement to the browser host for the first list", async () => {
  const execute = vi.fn<BrowserTransport>(async () => ({ tabs: [] }));
  const select = vi.fn<BrowserHost["select"]>(async () => ({ execute }));
  const { tool } = setup("allowed-once", select);
  const signal = new AbortController().signal;
  await tool.execute({ action: "list", requireWebView: true }, signal);
  expect(select).toHaveBeenCalledWith(
    expect.objectContaining({ operation: "list", requireWebView: true }),
    signal,
  );
  expect(execute).toHaveBeenCalledWith(
    { sessionId: "chat", operation: "list", tabId: undefined },
    signal,
  );
});

test("screenshot captures only the approved page and returns an image block", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  const data = "/9j/2Q==";
  transport.mockImplementation(async ({ operation }) =>
    operation === "inspect" ? target : { data },
  );
  const content = await tool.execute({ action: "screenshot" }, signal);
  expect(content).toEqual([
    { type: "image", mimeType: "image/jpeg", data },
    { type: "text", text: expect.stringContaining("screenshotId") },
  ]);
  expect(requestApproval).toHaveBeenCalledWith(
    { kind: "browser-use", action: "screenshot", origin: target.origin, arguments: {} },
    expect.any(String),
    signal,
    expect.any(Object),
  );
  expect(transport).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: "screenshot", expected: target }),
    signal,
  );
});

test("clickAt rechecks the screenshot after approval and only dispatches on an unchanged page", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  const original = "/9j/2Q==";
  let data = original;
  transport.mockImplementation(async ({ operation }) => {
    if (operation === "inspect") return target;
    if (operation === "screenshot") return { data };
    return { performed: operation };
  });
  const capture = await tool.execute({ action: "screenshot" }, signal);
  const metadata = capture[1];
  if (metadata?.type !== "text") throw new Error("Missing screenshot ID");
  const { screenshotId } = JSON.parse(metadata.text) as { screenshotId: string };
  const point = { screenshotId, x: 0.6, y: 0.8 };
  data = "/9j/AA==";
  await expect(tool.execute({ action: "clickAt", point }, signal)).rejects.toThrow(
    "looks different",
  );
  expect(transport.mock.calls.some(([request]) => request.operation === "clickAt")).toBe(false);
  data = original;
  await expect(tool.execute({ action: "clickAt", point }, signal)).resolves.toEqual([
    { type: "text", text: JSON.stringify({ performed: "clickAt" }) },
  ]);
  expect(requestApproval).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: "clickAt", arguments: { point } }),
    expect.any(String),
    signal,
    expect.any(Object),
  );
  expect(transport).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: "clickAt", expected: target, point }),
    signal,
  );
});

test("visual targeting focuses before rechecking the screenshot and blocks a mismatched pixel", async () => {
  const { transport, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  const color = { rgb: [220, 24, 66], tolerance: 30, minY: 0.85 };
  const colorPoint = { x: 0.48, y: 0.96 };
  let pointMatches = false;
  transport.mockImplementation(async (request) => {
    if (request.operation === "inspect") return target;
    if (request.operation === "screenshot") {
      expect(request.color).toEqual(color);
      return { data: "/9j/2Q==", visual: request.point ? { pointMatches } : { colorPoint } };
    }
    return { performed: request.operation };
  });
  const capture = await tool.execute({ action: "screenshot", color }, signal);
  const metadata = capture[1];
  if (metadata?.type !== "text") throw new Error("Missing screenshot metadata");
  const shot = JSON.parse(metadata.text);
  expect(shot.colorPoint).toEqual(colorPoint);
  const point = { ...colorPoint, screenshotId: shot.screenshotId, expectedColor: color };

  transport.mockClear();
  await expect(tool.execute({ action: "clickAt", point }, signal)).rejects.toThrow(
    "expected color",
  );
  expect(transport.mock.calls.map(([request]) => request.operation)).toEqual([
    "inspect",
    "focusPointer",
    "screenshot",
  ]);
  pointMatches = true;
  await expect(tool.execute({ action: "clickAt", point }, signal)).resolves.toEqual([
    { type: "text", text: JSON.stringify({ performed: "clickAt" }) },
  ]);
  expect(transport.mock.calls.at(-1)?.[0].operation).toBe("clickAt");
});

test("color targeting tolerates unrelated animation but rejects a changed region or point", async () => {
  const { transport, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  const color = { rgb: [220, 24, 66], tolerance: 30, minY: 0.85 };
  const colorPoint = { x: 0.48, y: 0.96 };
  let region = [850, 1280, [220, 24, 66]];
  let currentPage = target;
  transport.mockImplementation(async (request) => {
    if (request.operation === "inspect") return currentPage;
    if (request.operation === "screenshot") {
      return request.point
        ? { data: "/9j/AA==", visual: { pointMatches: true, region } }
        : { data: "/9j/2Q==", visual: { colorPoint, region } };
    }
    return { performed: request.operation };
  });
  const capture = await tool.execute({ action: "screenshot", color }, signal);
  const metadata = capture[1];
  if (metadata?.type !== "text") throw new Error("Missing screenshot metadata");
  const { screenshotId, regionId, region: samples } = JSON.parse(metadata.text);
  expect(regionId).toMatch(/^[a-f0-9]{64}$/);
  expect(samples).toBeUndefined();
  const point = { ...colorPoint, screenshotId, regionId, expectedColor: color };
  await expect(tool.execute({ action: "clickAt", point }, signal)).resolves.toEqual([
    { type: "text", text: JSON.stringify({ performed: "clickAt" }) },
  ]);

  transport.mockClear();
  await expect(
    tool.execute({ action: "clickAt", point: { ...point, x: 0.49 } }, signal),
  ).rejects.toThrow("target changed");
  currentPage = { ...target, address: target.address + "other" };
  await expect(tool.execute({ action: "clickAt", point }, signal)).rejects.toThrow(
    "target changed",
  );
  currentPage = target;
  region = [850, 1280, [221, 24, 66]];
  await expect(tool.execute({ action: "clickAt", point }, signal)).rejects.toThrow(
    "target changed",
  );
  expect(transport.mock.calls.some(([request]) => request.operation === "clickAt")).toBe(false);
});

test("WebView zoom requires an approved scale and operates on the inspected tab", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  for (const args of [
    { action: "zoom" },
    { action: "zoom", scale: 0.25 },
    { action: "scroll", scale: 0.75, deltaY: 100 },
  ]) {
    await expect(tool.execute(args, signal)).rejects.toThrow();
  }
  expect(transport).not.toHaveBeenCalled();
  expect(requestApproval).not.toHaveBeenCalled();

  await expect(tool.execute({ action: "zoom", scale: 0.75 }, signal)).resolves.toEqual([
    { type: "text", text: JSON.stringify({ performed: "zoom" }) },
  ]);
  expect(requestApproval).toHaveBeenLastCalledWith(
    expect.objectContaining({ action: "zoom", origin: target.origin, arguments: { scale: 0.75 } }),
    expect.any(String),
    signal,
    expect.any(Object),
  );
  expect(transport).toHaveBeenLastCalledWith(
    expect.objectContaining({
      operation: "zoom",
      sessionId: "chat",
      expected: target,
      scale: 0.75,
    }),
    signal,
  );

  const denied = setup("rejected");
  await expect(denied.tool.execute({ action: "zoom", scale: 0.75 }, signal)).rejects.toThrow(
    "not approved",
  );
  expect(denied.transport.mock.calls.map(([request]) => request.operation)).toEqual(["inspect"]);
});

test("denied reads and clicks never execute the browser action", async () => {
  const { transport, tool } = setup("rejected");
  const signal = new AbortController().signal;
  await expect(tool.execute({ action: "snapshot" }, signal)).rejects.toThrow("not approved");
  await expect(tool.execute({ action: "screenshot" }, signal)).rejects.toThrow("not approved");
  await expect(tool.execute({ action: "click", ref }, signal)).rejects.toThrow("not approved");
  await expect(tool.execute({ action: "typeText", ref, value: "demo" }, signal)).rejects.toThrow(
    "not approved",
  );
  expect(transport.mock.calls.map(([request]) => request.operation)).toEqual([
    "inspect",
    "inspect",
    "inspect",
    "describe",
    "inspect",
    "describe",
  ]);
});

test("shares file bytes only after approving their paths and the inspected upload control", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-upload-"));
  const path = join(directory, "sample.txt");
  try {
    await writeFile(path, "sample");
    const uploads = {
      ...detail,
      role: "file",
      fillable: false,
      file: { accept: ".txt", multiple: false, directory: false },
    };
    const signal = new AbortController().signal;
    for (const outcome of ["allowed-once", "rejected"] as const) {
      const { tool, transport, requestApproval } = setup(outcome);
      transport.mockResolvedValueOnce(target).mockResolvedValueOnce(uploads);
      const result = tool.execute({ action: "setFiles", ref, paths: [path] }, signal);
      if (outcome === "rejected") {
        await expect(result).rejects.toThrow("not approved");
        expect(transport).toHaveBeenCalledTimes(2);
        continue;
      }
      await result;
      expect(requestApproval).toHaveBeenCalledWith(
        {
          kind: "browser-use",
          action: "setFiles",
          origin: target.origin,
          arguments: {
            files: [{ path: expect.stringMatching(/sample[.]txt$/), name: "sample.txt" }],
          },
        },
        expect.any(String),
        signal,
        { timeoutMs: 120_000 },
      );
      expect(transport).toHaveBeenLastCalledWith(
        expect.objectContaining({
          operation: "setFiles",
          reference: ref,
          expected: { ...target, ...uploads },
          files: [{ name: "sample.txt", type: "text/plain", data: "c2FtcGxl" }],
        }),
        signal,
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("requires a discovered drop region before exposing files", async () => {
  const { tool, transport, requestApproval } = setup("allowed-once");
  const signal = new AbortController().signal;
  await expect(
    tool.execute({ action: "dropFiles", ref, paths: ["sample.txt"] }, signal),
  ).rejects.toThrow("Find a visible file drop region");
  expect(transport.mock.calls.map(([request]) => request.operation)).toEqual([
    "inspect",
    "describe",
  ]);
  expect(requestApproval).not.toHaveBeenCalled();
});

test.each([{ status: "selected", names: ["sample.txt"] }, { status: "cancelled" }])(
  "returns a manual picker result with status $status",
  async (selection) => {
    const { tool, transport } = setup("allowed-once");
    transport
      .mockResolvedValueOnce(target)
      .mockResolvedValueOnce({
        ...detail,
        role: "file",
        file: { accept: "", multiple: false, directory: false },
      })
      .mockResolvedValueOnce({ status: "waiting" })
      .mockResolvedValueOnce(selection);
    const signal = new AbortController().signal;
    await expect(tool.execute({ action: "chooseFiles", ref }, signal)).resolves.toEqual([
      { type: "text", text: JSON.stringify(selection) },
    ]);
    expect(transport.mock.calls.map(([request]) => request.operation)).toEqual([
      "inspect",
      "describe",
      "chooseFiles",
      "fileSelection",
    ]);
  },
);

test("binds a DOM query to the inspected page and rejects unauthorized or invalid queries", async () => {
  const { tool, transport, requestApproval } = setup("allowed-once");
  const signal = new AbortController().signal;
  const query = { scope: ".grid", selector: "b", limit: 200, styles: ["background-color"] };
  await tool.execute({ action: "query", query }, signal);
  expect(requestApproval).toHaveBeenCalledWith(
    { kind: "browser-use", action: "query", origin: target.origin, arguments: { query } },
    expect.any(String),
    signal,
    { timeoutMs: 120_000 },
  );
  expect(transport).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: "query", query, expected: target }),
    expect.any(AbortSignal),
  );

  const denied = setup("rejected");
  await expect(denied.tool.execute({ action: "query", query }, signal)).rejects.toThrow(
    "not approved",
  );
  expect(denied.transport.mock.calls.map(([request]) => request.operation)).toEqual(["inspect"]);
  await expect(
    tool.execute({ action: "query", query: { ...query, limit: 257 } }, signal),
  ).rejects.toThrow();
  await expect(tool.execute({ action: "snapshot", query }, signal)).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(2);
});

test("waits for results within one snapshot approval and one page scope", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  transport.mockResolvedValueOnce(target);
  transport.mockResolvedValueOnce({ waitingFor: "the requested visible text" });
  transport.mockResolvedValueOnce({ text: "Search results", controls: [] });
  const signal = new AbortController().signal;
  await expect(
    tool.execute({ action: "snapshot", waitForText: "Search results" }, signal),
  ).resolves.toEqual([{ type: "text", text: '{"text":"Search results","controls":[]}' }]);
  expect(requestApproval).toHaveBeenCalledOnce();
  expect(transport.mock.calls.slice(1).map(([request]) => request)).toEqual([
    expect.objectContaining({
      operation: "snapshot",
      expected: target,
      waitForText: "Search results",
    }),
    expect.objectContaining({
      operation: "snapshot",
      expected: target,
      waitForText: "Search results",
    }),
  ]);
});

test("recovers a read interrupted by navigation without asking for approval again", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  transport.mockRejectedValueOnce(new Error("Browser address is unavailable"));
  transport.mockResolvedValueOnce(target);
  transport.mockRejectedValueOnce(new Error("Browser operation was interrupted"));
  transport.mockResolvedValueOnce({ controls: [] });
  const signal = new AbortController().signal;
  await expect(
    tool.execute({ action: "find", locator: { role: "button" } }, signal),
  ).resolves.toEqual([{ type: "text", text: '{"controls":[]}' }]);
  expect(transport.mock.calls.map(([request]) => request.operation)).toEqual([
    "inspect",
    "inspect",
    "find",
    "find",
  ]);
  expect(requestApproval).toHaveBeenCalledOnce();
});

test("waits through a slow initial navigation before trying a snapshot", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  try {
    transport.mockImplementationOnce(async () => {
      now += 6_000;
      throw new Error("Browser page is not ready");
    });
    transport.mockResolvedValueOnce(target);
    transport.mockRejectedValueOnce(new Error("Browser operation timed out"));
    transport.mockResolvedValueOnce({ text: "Ready" });
    await expect(
      tool.execute({ action: "snapshot" }, new AbortController().signal),
    ).resolves.toEqual([{ type: "text", text: '{"text":"Ready"}' }]);
    expect(transport.mock.calls.map(([request]) => request.operation)).toEqual([
      "inspect",
      "inspect",
      "snapshot",
      "snapshot",
    ]);
    expect(requestApproval).toHaveBeenCalledOnce();
  } finally {
    clock.mockRestore();
  }
});

test.each([{}, { wait: false }])(
  "find returns no matches without waiting (%j)",
  async (options) => {
    const { transport, tool } = setup("allowed-once");
    transport.mockResolvedValueOnce(target);
    transport.mockResolvedValueOnce({ waitingFor: "a matching visible control" });
    await expect(
      tool.execute(
        { action: "find", locator: { text: "Missing" }, ...options },
        new AbortController().signal,
      ),
    ).resolves.toEqual([{ type: "text", text: '{"controls":[]}' }]);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: "find", wait: false }),
      expect.any(AbortSignal),
    );
  },
);

test("find waits for a match when explicitly requested", async () => {
  const { transport, tool } = setup("allowed-once");
  transport.mockResolvedValueOnce(target);
  transport.mockResolvedValueOnce({ waitingFor: "a matching visible control" });
  const match = { ...detail, ref };
  transport.mockResolvedValueOnce({ controls: [match] });
  await expect(
    tool.execute(
      { action: "find", locator: { text: detail.name }, wait: true },
      new AbortController().signal,
    ),
  ).resolves.toEqual([{ type: "text", text: JSON.stringify({ controls: [match] }) }]);
  expect(transport.mock.calls.slice(1).map(([request]) => request)).toEqual([
    expect.objectContaining({ operation: "find", wait: true }),
    expect.objectContaining({ operation: "find", wait: true }),
  ]);
});

test.each([
  {
    args: { action: "snapshot", waitForText: "Upload complete" },
    pending: {
      waitingFor: "the requested visible text",
      page: { title: "Upload", url: target.address, text: "Processing video" },
    },
    result: {},
  },
  {
    args: { action: "find", locator: { selector: ".cover-editor" }, wait: true },
    pending: { waitingFor: "a matching visible control" },
    result: { controls: [] },
  },
])("$args.action can return an unmet condition while preserving strict waits", async (fixture) => {
  const clock = vi.spyOn(performance, "now");
  try {
    for (const reportTimeout of [true, false]) {
      const { transport, requestApproval, tool } = setup("allowed-once");
      clock.mockReturnValue(0);
      transport.mockResolvedValueOnce(target);
      transport.mockImplementationOnce(async () => {
        clock
          .mockReturnValueOnce(browserObservationBudgetMs - 1)
          .mockReturnValue(browserObservationBudgetMs);
        return fixture.pending;
      });
      const read = tool.execute(
        { ...fixture.args, ...(reportTimeout && { onTimeout: "return" }) },
        new AbortController().signal,
      );
      if (reportTimeout) {
        await expect(read).resolves.toEqual([
          {
            type: "text",
            text: JSON.stringify({ timedOut: true, ...fixture.pending, ...fixture.result }),
          },
        ]);
      } else {
        await expect(read).rejects.toThrow(fixture.pending.waitingFor);
      }
      expect(requestApproval).toHaveBeenCalledOnce();
      expect(transport).toHaveBeenCalledTimes(2);
    }
  } finally {
    clock.mockRestore();
  }
});

test("returns unmet condition when a subsequent poll exhausts the observation deadline", async () => {
  const { transport, tool } = setup("allowed-once");
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  try {
    const pending = {
      waitingFor: "the requested visible text",
      page: { title: "Publish", url: target.address, text: "Draft ready" },
    };
    transport.mockResolvedValueOnce(target);
    transport.mockImplementationOnce(async () => {
      now += 100;
      return pending;
    });
    transport.mockImplementationOnce(async () => {
      now += browserObservationBudgetMs;
      throw new Error("Browser operation timed out");
    });
    await expect(
      tool.execute(
        { action: "snapshot", waitForText: "Published", onTimeout: "return" },
        new AbortController().signal,
      ),
    ).resolves.toEqual([
      {
        type: "text",
        text: JSON.stringify({ timedOut: true, ...pending }),
      },
    ]);
  } finally {
    clock.mockRestore();
  }
});

test("a browser read failure remains an error with onTimeout enabled", async () => {
  const { transport, tool } = setup("allowed-once");
  transport.mockResolvedValueOnce(target);
  const error = new Error("Browser tab or site changed. Take a new snapshot.");
  transport.mockRejectedValueOnce(error);
  await expect(
    tool.execute(
      { action: "snapshot", waitForText: "Upload complete", onTimeout: "return" },
      new AbortController().signal,
    ),
  ).rejects.toBe(error);
});

test.each([
  { action: "snapshot" },
  { action: "find", locator: { text: "Results" } },
  { action: "query", query: { selector: "main" } },
])("retries $action on a navigation race within the approved scope", async (args) => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const page = { text: "Results" };
  transport.mockResolvedValueOnce(target);
  transport.mockRejectedValueOnce(new Error("Browser page changed"));
  transport.mockResolvedValueOnce(page);
  await expect(tool.execute(args, new AbortController().signal)).resolves.toEqual([
    { type: "text", text: JSON.stringify(page) },
  ]);
  expect(requestApproval).toHaveBeenCalledOnce();
  const read = expect.objectContaining({ operation: args.action, expected: target });
  expect(transport.mock.calls.slice(1).map(([request]) => request)).toEqual([read, read]);
});

test("stops reading if navigation changes the approved tab or origin", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const error = new Error("Browser tab or site changed. Take a new snapshot.");
  transport.mockResolvedValueOnce(target);
  transport.mockRejectedValueOnce(new Error("Browser page changed"));
  transport.mockRejectedValueOnce(error);
  await expect(tool.execute({ action: "snapshot" }, new AbortController().signal)).rejects.toBe(
    error,
  );
  expect(transport).toHaveBeenCalledTimes(3);
  expect(requestApproval).toHaveBeenCalledOnce();
});

test("does not replay a click when the browser page changes", async () => {
  const { transport, tool } = setup("allowed-once");
  const error = new Error("Browser page changed");
  transport.mockResolvedValueOnce(target);
  transport.mockResolvedValueOnce(detail);
  transport.mockRejectedValueOnce(error);
  await expect(tool.execute({ action: "click", ref }, new AbortController().signal)).rejects.toBe(
    error,
  );
  expect(transport.mock.calls.map(([request]) => request.operation)).toEqual([
    "inspect",
    "describe",
    "click",
  ]);
});

test("shares observation budget across inspect and read while excluding approval time", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  try {
    transport.mockImplementationOnce(async () => {
      now += 1_000;
      return target;
    });
    const approve = requestApproval.getMockImplementation()!;
    requestApproval.mockImplementationOnce((...args) => {
      now += 30_000;
      return approve(...args);
    });
    transport.mockImplementationOnce(async () => {
      now += browserObservationBudgetMs - 1_000;
      return { controls: [] };
    });
    await expect(
      tool.execute({ action: "snapshot" }, new AbortController().signal),
    ).rejects.toThrow("Timed out waiting for the browser page");
    expect(transport.mock.calls.map(([request]) => request.timeoutMs)).toEqual([
      browserObservationBudgetMs,
      browserObservationBudgetMs - 1_000,
    ]);
  } finally {
    clock.mockRestore();
  }
});

test("binds explicit caret placement to the same approval and transport request", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  await tool.execute({ action: "typeText", value: "sample", ref, caret: "end" }, signal);
  expect(requestApproval).toHaveBeenCalledWith(
    expect.objectContaining({ arguments: { value: "sample", caret: "end" } }),
    expect.any(String),
    signal,
    { timeoutMs: 120_000 },
  );
  expect(transport).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: "typeText", reference: ref, caret: "end" }),
    signal,
  );
  await expect(tool.execute({ action: "press", key: "a", caret: "end" }, signal)).rejects.toThrow();
});

test("approves the requested key and binds its control before dispatch", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  await tool.execute({ action: "press", key: "Enter", ref }, signal);
  expect(requestApproval).toHaveBeenCalledWith(
    { kind: "browser-use", action: "press", origin: target.origin, arguments: { key: "Enter" } },
    expect.stringContaining(detail.name),
    signal,
    { timeoutMs: 120_000 },
  );
  expect(transport).toHaveBeenLastCalledWith(
    expect.objectContaining({
      operation: "press",
      key: "Enter",
      reference: ref,
      expected: { ...target, ...detail },
    }),
    signal,
  );
});

test("approves page-level keyboard options without describing a control", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  const keyboard = { key: "1", code: "Numpad1", modifiers: ["Alt"], holdMs: 1 };
  await tool.execute({ action: "press", ...keyboard }, signal);
  expect(requestApproval).toHaveBeenCalledWith(
    {
      kind: "browser-use",
      action: "press",
      origin: target.origin,
      arguments: keyboard,
    },
    expect.any(String),
    signal,
    { timeoutMs: 120_000 },
  );
  expect(transport.mock.calls.map(([request]) => request.operation)).toEqual(["inspect", "press"]);
  expect(transport).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: "press", ...keyboard, expected: target }),
    signal,
  );
});

test("open authorizes the destination and opens a tab without inspecting an existing tab", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  await tool.execute({ action: "open", url: "https://example.com" }, signal);
  expect(requestApproval).toHaveBeenCalledWith(
    {
      kind: "browser-use",
      action: "open",
      origin: target.origin,
      arguments: { url: target.address },
    },
    expect.any(String),
    signal,
    { timeoutMs: 120_000 },
  );
  expect(transport).toHaveBeenCalledExactlyOnceWith(
    { sessionId: "chat", operation: "open", url: target.address },
    signal,
  );
});

test("denied website navigation never reaches the desktop host", async () => {
  const { transport, tool } = setup("rejected");
  await expect(
    tool.execute({ action: "open", url: target.address }, new AbortController().signal),
  ).rejects.toThrow("not approved");
  expect(transport).not.toHaveBeenCalled();
});

test.each([
  "WebKit navigation timed out",
  "BrowserError: WebKit browser timed out",
  "Load request cancelled",
  "Open this chat in Loop Desktop before opening a website",
])("open verifies the active page without replay after %s", async (message) => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  transport.mockRejectedValueOnce(new Error(message));
  const signal = new AbortController().signal;
  await expect(tool.execute({ action: "open", url: target.address }, signal)).resolves.toEqual([
    { type: "text", text: JSON.stringify({ opened: target.address }) },
  ]);
  expect(transport.mock.calls.map(([request]) => request)).toEqual([
    { sessionId: "chat", operation: "open", url: target.address },
    { sessionId: "chat", operation: "inspect" },
  ]);
  expect(requestApproval).toHaveBeenCalledOnce();
});

test("open preserves its original error if the active page is a different address", async () => {
  const { transport, tool } = setup("allowed-once");
  const error = new Error("This chat is not currently bound to the Loop Desktop browser");
  transport.mockRejectedValueOnce(error);
  await expect(
    tool.execute({ action: "open", url: target.origin + "/other" }, new AbortController().signal),
  ).rejects.toBe(error);
});

test("an existing page cannot satisfy a failed explicit new-tab request", async () => {
  const { transport, tool } = setup("allowed-once");
  const error = new Error("The desktop browser did not confirm the selected tab");
  transport.mockRejectedValueOnce(error);
  await expect(
    tool.execute(
      { action: "open", url: target.address, newTab: true },
      new AbortController().signal,
    ),
  ).rejects.toBe(error);
  expect(transport).toHaveBeenCalledOnce();
});

test("scroll binds the current page and sends the approved viewport delta", async () => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  const signal = new AbortController().signal;
  await tool.execute({ action: "scroll", deltaY: 600 }, signal);
  expect(requestApproval).toHaveBeenCalledWith(
    { kind: "browser-use", action: "scroll", origin: target.origin, arguments: { deltaY: 600 } },
    expect.any(String),
    signal,
    { timeoutMs: 120_000 },
  );
  expect(transport).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: "scroll", expected: target, deltaY: 600 }),
    signal,
  );
});

test.each([
  { action: "scroll" },
  { action: "scroll", deltaY: 4001 },
  { action: "snapshot", deltaY: 200 },
  { action: "open" },
  { action: "open", url: "file:///example.html" },
  { action: "open", url: "https://user@example.com" },
  { action: "snapshot", url: target.address },
  { action: "snapshot", ref },
  { action: "click" },
  { action: "click", ref, value: "demo" },
  { action: "fill", ref },
  { action: "fill", value: "demo" },
  { action: "typeText", ref, value: "" },
  { action: "typeText", ref },
  { action: "typeText", value: "demo" },
  { action: "evaluate", code: "1 + 1" },
])("rejects invalid action arguments before contacting the browser: %j", async (args) => {
  const { transport, requestApproval, tool } = setup("allowed-once");
  await expect(tool.execute(args, new AbortController().signal)).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  expect(requestApproval).not.toHaveBeenCalled();
});

test("an automatic switch asks permission to reopen the address and rejects old references", async () => {
  const execute = vi.fn<BrowserTransport>(async ({ operation }) =>
    operation === "inspect" ? target : { performed: operation },
  );
  const select = vi.fn(async () => ({ execute, resumeAddress: target.address }));
  const denied = setup("rejected", select);
  const signal = new AbortController().signal;
  await expect(denied.tool.execute({ action: "snapshot" }, signal)).rejects.toThrow("not approved");
  expect(execute).not.toHaveBeenCalled();

  const allowed = setup("allowed-once", select);
  await expect(allowed.tool.execute({ action: "click", ref }, signal)).rejects.toThrow(
    "fresh snapshot",
  );
  expect(execute).not.toHaveBeenCalled();
  await allowed.tool.execute({ action: "snapshot" }, signal);
  expect(execute.mock.calls.map(([request]) => request.operation)).toEqual([
    "open",
    "inspect",
    "snapshot",
  ]);
  expect(allowed.transport).not.toHaveBeenCalled();
  expect(
    allowed.requestApproval.mock.calls.map(
      ([request]) => request.kind === "browser-use" && request.action,
    ),
  ).toEqual(["open", "snapshot"]);
});

test("backs off polling interval for repeated waitForText observation checks", async () => {
  const { transport, tool } = setup("allowed-once");
  const timestamps: number[] = [];
  transport.mockResolvedValueOnce(target);
  transport.mockImplementation(async () => {
    timestamps.push(performance.now());
    if (timestamps.length < 4) return { waitingFor: "the requested visible text" };
    return { text: "Loaded", controls: [] };
  });

  await expect(
    tool.execute({ action: "snapshot", waitForText: "Loaded" }, new AbortController().signal),
  ).resolves.toEqual([{ type: "text", text: '{"text":"Loaded","controls":[]}' }]);

  expect(timestamps).toHaveLength(4);
  const gaps = [
    timestamps[1]! - timestamps[0]!,
    timestamps[2]! - timestamps[1]!,
    timestamps[3]! - timestamps[2]!,
  ];
  // 200ms -> 400ms -> 800ms backoff (with timer tolerance)
  expect(gaps[0]).toBeGreaterThanOrEqual(150);
  expect(gaps[1]).toBeGreaterThanOrEqual(320);
  expect(gaps[2]).toBeGreaterThanOrEqual(650);
});

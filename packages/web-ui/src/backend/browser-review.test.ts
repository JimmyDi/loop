import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

import { createBrowserReview } from "./browser-review";
import type { BrowserTransport } from "./browser-transport";
import { browserArguments } from "./browser-tool-arguments";

const signal = new AbortController().signal;
const expected = { origin: "https://example.test", tab: "demo", address: "https://example.test/" };
const send = { sessionId: "fixture", operation: "press", key: "Enter", expected } as const;
const submission = {
  kind: "message",
  account: "sample",
  target: "demo",
  content: "fixture message",
} as const;
const reviewer = () => ({ abort: vi.fn(async () => {}), requestUserInput: vi.fn() });

test.each(["verification required", "sign-in required", "access restricted"])(
  "%s stops the task without a question or replay",
  async (reason) => {
    const session = reviewer();
    const execute = vi
      .fn<BrowserTransport>()
      .mockRejectedValueOnce(new Error("Browser paused: " + reason));
    await expect(createBrowserReview(".", () => session)(execute)(send, signal)).rejects.toThrow(
      reason,
    );
    expect(session.abort).toHaveBeenCalledOnce();
    expect(session.requestUserInput).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledOnce();
  },
);

test.each(["click", "clickAt", "press", "submit"] as const)(
  "ordinary %s uses the original request and result",
  async (operation) => {
    const session = reviewer();
    const request = { ...send, operation };
    const execute = vi.fn<BrowserTransport>().mockResolvedValue({ performed: operation });
    expect(await createBrowserReview(".", () => session)(execute)(request, signal)).toEqual({
      performed: operation,
    });
    expect(execute).toHaveBeenCalledExactlyOnceWith(request, signal);
    expect(session.requestUserInput).not.toHaveBeenCalled();
    expect(session.abort).not.toHaveBeenCalled();
  },
);

test.each([true, false])(
  "optional duplicate protection survives a lost response %s without locking unrelated actions",
  async (lost) => {
    const directory = await mkdtemp(join(tmpdir(), "review-"));
    try {
      const session = reviewer();
      const execute = vi.fn<BrowserTransport>(async (req) => {
        if (lost && req.operation === "press") throw new Error("lost response");
        return { performed: req.operation };
      });
      const review = createBrowserReview(directory, () => session);
      expect(await review(execute, submission)(send, signal)).toMatchObject({
        deliveryVerified: false,
      });
      await expect(
        createBrowserReview(directory, () => session)(execute, submission)(send, signal),
      ).rejects.toThrow("already attempted");
      expect(execute).toHaveBeenCalledOnce();
      const folder = join(directory, "browser-submissions");
      expect(await readFile(join(folder, (await readdir(folder))[0]!), "utf8")).toBe("pending");
      expect(await review(execute)({ ...send, operation: "scroll", deltaY: 1 }, signal)).toEqual({
        performed: "scroll",
      });
      expect(session.requestUserInput).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test("only final actions accept submission details", () => {
  expect(browserArguments.safeParse({ action: "press", key: "Enter", submission }).success).toBe(
    true,
  );
  expect(browserArguments.safeParse({ action: "snapshot", submission }).success).toBe(false);
});

const checks = {
  account: ".account",
  target: ".target",
  editor: "textarea",
  control: "textarea",
  receipt: ".sent",
};

test.each(["account", "target", "draft", "duplicate", "delivered"])(
  "rejects unsafe preflight %s before dispatch",
  async (submissionStatus) => {
    const session = reviewer();
    const transport = vi.fn<BrowserTransport>(async () => ({ submissionStatus }));
    const run = createBrowserReview(".", () => session)(transport, { ...submission, checks });
    await expect(run(send, signal)).rejects.toThrow(/Not dispatched|Do not resend/);
    expect(transport.mock.calls.map(([req]) => req.operation)).toEqual(["query"]);
    expect(session.requestUserInput).not.toHaveBeenCalled();
  },
);

test.each([true, false])(
  "automatic receipt checks never replay a submission, lost response %s",
  async (lost) => {
    const directory = await mkdtemp(join(tmpdir(), "review-"));
    try {
      const session = reviewer();
      let sent = false;
      const transport = vi.fn<BrowserTransport>(async (req) => {
        if (req.operation === "query") return { submissionStatus: sent ? "delivered" : "ready" };
        sent = true;
        if (lost) throw new Error("Connection lost");
        return { performed: "press" };
      });
      const run = createBrowserReview(directory, () => session)(transport, {
        ...submission,
        checks,
      });
      expect(await run(send, signal)).toMatchObject({ deliveryVerified: true });
      expect(transport.mock.calls.map(([req]) => req.operation)).toEqual([
        "query",
        "press",
        "query",
        "query",
      ]);
      expect(session.requestUserInput).not.toHaveBeenCalled();
      expect(session.abort).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

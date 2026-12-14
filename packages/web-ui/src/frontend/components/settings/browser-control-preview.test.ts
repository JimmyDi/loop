// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";

import { pollBrowserPreview } from "./browser-control-preview";

test("slows unchanged previews, pauses screenshots while hidden, and refreshes on demand", async () => {
  vi.useFakeTimers();
  const frame = { image: "AQ==", width: 1280, height: 720 };
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_path: string, init: RequestInit) => {
      const { action } = JSON.parse(String(init.body));
      requests.push(action);
      return Response.json(action === "preview" ? frame : {});
    }),
  );
  let hidden = false;
  const visibility = vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  const onFrame = vi.fn();
  const poll = pollBrowserPreview("example", "token", onFrame, vi.fn());
  try {
    await vi.advanceTimersByTimeAsync(900);
    expect(requests).toEqual(["preview", "preview", "preview"]);
    expect(onFrame).toHaveBeenCalledExactlyOnceWith(frame);
    await vi.advanceTimersByTimeAsync(600);
    expect(requests).toHaveLength(3);
    poll.refreshNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toHaveLength(4);
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(7_000);
    expect(requests.slice(4)).toEqual(["heartbeat", "heartbeat"]);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(requests.at(-1)).toBe("preview");
  } finally {
    poll.stop();
    visibility.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

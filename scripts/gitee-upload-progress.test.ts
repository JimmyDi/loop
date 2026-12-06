import { afterEach, expect, test, vi } from "vitest";
import { trackGiteeUpload } from "./gitee-upload-progress.ts";

afterEach(() => vi.useRealTimers());

test("reports a stalled start, file progress and HTTP response without logging multipart fields", async () => {
  vi.useFakeTimers();
  const log = vi.fn();
  const progress = trackGiteeUpload(new Blob(["test"]), "synthetic.dmg", log);
  try {
    vi.advanceTimersByTime(15_000);
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining("0/4 file bytes read"));

    const form = new FormData();
    form.set("access_token", "synthetic-token");
    form.set("file", progress.file);
    const request = new Request("https://example.test", { method: "POST", body: form });
    await request.arrayBuffer();

    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("HTTP client started reading the file"),
    );
    expect(log).toHaveBeenLastCalledWith(
      expect.stringContaining("waiting for the Gitee response (4/4 file bytes read"),
    );
    vi.advanceTimersByTime(15_000);
    expect(log).toHaveBeenLastCalledWith(
      expect.stringContaining("still waiting for the Gitee response"),
    );

    progress.response(201);
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining("Gitee returned HTTP 201"));
    expect(log.mock.calls.flat().join("\n")).not.toContain("synthetic-token");
  } finally {
    progress.stop();
  }
  vi.advanceTimersByTime(15_000);
  expect(log).toHaveBeenLastCalledWith(expect.stringContaining("Gitee returned HTTP 201"));
});

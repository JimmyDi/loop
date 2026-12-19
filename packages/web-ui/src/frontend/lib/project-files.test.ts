import { expect, test, vi } from "vitest";

import { readProjectFileText } from "./project-files";

test("reads all pages in byte offset order and rejects an incomplete copy", async () => {
  const fetch = vi.fn(async (url: string) =>
    Response.json(
      url.includes("offset=3")
        ? { kind: "text", text: "end" }
        : { kind: "text", text: "文", nextOffset: 3 },
    ),
  );
  vi.stubGlobal("fetch", fetch);
  try {
    const read = () => readProjectFileText("example", "file.json", "target");
    expect(await read()).toBe("文end");
    expect(fetch.mock.calls.map(([url]) => url.split("?")[1])).toEqual([
      "link=target",
      "link=target&offset=3",
    ]);
    fetch.mockResolvedValue(Response.json({ kind: "unsupported" }));
    fetch.mockResolvedValueOnce(Response.json({ kind: "text", text: "first", nextOffset: 5 }));
    await expect(read()).rejects.toThrow("File text unavailable");
  } finally {
    vi.unstubAllGlobals();
  }
});

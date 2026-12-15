import { afterEach, expect, test, vi } from "vitest";
import { mirrorRelease } from "./gitee-release.ts";

const file = new Blob(["abc"]);
const release = {
  tag: "v1.0.0",
  commit: "a".repeat(40),
  name: "Loop",
  body: "Notes",
  files: new Map([["loop.tgz", file]]),
};
const attachment = { id: 4, name: "loop.tgz", size: 3 };
const existing = { id: 2, tag_name: release.tag, name: release.name, body: release.body };
const sync = () => mirrorRelease("example/loop", "synthetic", release);

const mockApi = (...responses: Response[]) => {
  const calls = vi.fn(async (_url: string, _options: RequestInit) => {
    const response = responses.shift();
    if (!response) throw new Error("Unexpected API call");
    return response;
  });
  vi.stubGlobal("fetch", calls);
  return calls.mock.calls;
};

afterEach(() => vi.unstubAllGlobals());

test("creates a missing release, uploads multipart content and verifies the download", async () => {
  const calls = mockApi(
    new Response(null, { status: 404 }),
    Response.json(existing),
    Response.json([]),
    Response.json(attachment),
    new Response(file),
  );
  await sync();
  expect(calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET", "POST", "GET"]);
  expect((calls[1][1].body as URLSearchParams).get("target_commitish")).toBe(release.commit);
  expect(((calls[3][1].body as FormData).get("file") as File).name).toBe("loop.tgz");
  expect(calls[4][0]).toMatch(/\/2\/attach_files\/4\/download$/);
});

test("updates stale release notes and reuses a verified upload", async () => {
  const calls = mockApi(
    Response.json({ ...existing, body: "old" }),
    Response.json(existing),
    Response.json([attachment]),
    new Response(file),
  );
  await sync();
  expect(calls.map(([, options]) => options.method)).toEqual(["GET", "PATCH", "GET", "GET"]);
});

test("rejects a same-size conflict without overwriting it", async () => {
  const calls = mockApi(Response.json(existing), Response.json([attachment]), new Response("bad"));
  await expect(sync()).rejects.toThrow("conflicting");
  expect(calls.every(([, options]) => options.method === "GET")).toBe(true);
});

test("does not create a release on lookup failure", async () => {
  const calls = mockApi(new Response(null, { status: 503 }));
  await expect(sync()).rejects.toThrow("503");
  expect(calls).toHaveLength(1);
});

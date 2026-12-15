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

const mockApi = (...responses: (Response | Error)[]) => {
  const calls = vi.fn(async (_url: string, _options: RequestInit) => {
    const response = responses.shift();
    if (!response) throw new Error("Unexpected API call");
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal("fetch", calls);
  return calls.mock.calls;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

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
  vi.stubGlobal("setTimeout", (resume: () => void) => queueMicrotask(resume));
  const calls = mockApi(...Array.from({ length: 3 }, () => new Response(null, { status: 503 })));
  const result = expect(sync()).rejects.toThrow("503");
  await result;
  expect(calls.map(([, options]) => options.method)).toEqual(["GET", "GET", "GET"]);
});

test("checks for a saved upload after timeout and retries verification alone", async () => {
  vi.stubGlobal("setTimeout", (resume: () => void) => queueMicrotask(resume));
  const calls = mockApi(
    Response.json(existing),
    Response.json([]),
    new DOMException("slow", "TimeoutError"),
    Response.json([attachment]),
    new Response(null, { status: 502 }),
    new Response(file),
  );
  const result = sync();
  await result;
  expect(calls.map(([, options]) => options.method)).toEqual([
    "GET",
    "GET",
    "POST",
    "GET",
    "GET",
    "GET",
  ]);
  expect(calls[3][0]).toBe(calls[1][0]);
  expect(calls[5][0]).toBe(calls[4][0]);
});

test("keeps verified files, retries a missing file and continues after a size rejection", async () => {
  vi.stubGlobal("setTimeout", (resume: () => void) => queueMicrotask(resume));
  const calls = mockApi(
    Response.json(existing),
    Response.json([attachment]),
    new Response(file),
    Response.json([]),
    new Response(null, { status: 503 }),
    Response.json([]),
    new Response(null, { status: 413 }),
    Response.json([{ ...attachment, name: "SHA256SUMS" }]),
    new Response(file),
  );
  const files = new Map(release.files);
  files.set("installer.dmg", file);
  files.set("SHA256SUMS", file);
  const result = expect(
    mirrorRelease("example/loop", "synthetic", { ...release, files }),
  ).rejects.toThrow(/installer.dmg.*413.*size limit/);
  await result;
  expect(
    calls
      .filter(([, options]) => options.method === "POST")
      .map(([, options]) => ((options.body as FormData).get("file") as File).name),
  ).toEqual(["installer.dmg", "installer.dmg"]);
  expect(calls).toHaveLength(9);
});

import { afterEach, expect, test, vi } from "vitest";
import { mirrorRelease } from "./gitee-release.ts";

const release = {
  tag: "v1.0.0",
  commit: "a".repeat(40),
  name: "Loop",
  body: "Notes",
};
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

test("creates only the release metadata", async () => {
  const calls = mockApi(new Response(null, { status: 404 }), Response.json(existing));
  await sync();
  expect(calls.map(([, options]) => options.method)).toEqual(["GET", "POST"]);
  expect(Object.fromEntries(calls[1][1].body as URLSearchParams)).toEqual({
    tag_name: release.tag,
    name: release.name,
    body: release.body,
    prerelease: "false",
    target_commitish: release.commit,
  });
});

test("updates stale notes without touching attachments", async () => {
  const calls = mockApi(Response.json({ ...existing, body: "old" }), Response.json(existing));
  await sync();
  expect(calls.map(([, options]) => options.method)).toEqual(["GET", "PATCH"]);
  expect((calls[1][1].body as URLSearchParams).get("body")).toBe(release.body);
});

test("leaves a matching release unchanged", async () => {
  const calls = mockApi(Response.json(existing));
  await sync();
  expect(calls).toHaveLength(1);
});

test("does not create a release on lookup failure", async () => {
  vi.stubGlobal("setTimeout", (resume: () => void) => queueMicrotask(resume));
  const calls = mockApi(...Array.from({ length: 3 }, () => new Response(null, { status: 503 })));
  const result = expect(sync()).rejects.toThrow("503");
  await result;
  expect(calls.map(([, options]) => options.method)).toEqual(["GET", "GET", "GET"]);
});

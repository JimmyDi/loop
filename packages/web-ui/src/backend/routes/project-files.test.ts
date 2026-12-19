import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

import { localContext } from "../http/business-context";
import { allowsRemoteBusiness } from "../remote-access/remote-policy";
import { createRouter } from "../router";
import type { SessionRegistry } from "../session-registry";
import { projectFileRoutes } from "./project-files";

test("project files are scoped to the session's registered project and serve bounded previews", async () => {
  const parent = await mkdtemp(join(tmpdir(), "loop-project-preview-"));
  const root = join(parent, "project");
  const registry = {
    get: vi.fn(async (id: string) => ({ workspaceId: id === "standalone" ? null : "project" })),
    assertAvailable: vi.fn(),
    projects: { get: vi.fn(async () => ({ cwd: await realpath(root) })) },
  } as unknown as SessionRegistry;
  const route = projectFileRoutes(registry);
  const call = (
    mode = "",
    path = "",
    sessionId = "example",
    context = localContext,
    offset?: number,
  ) => {
    const url = new URL("http://localhost/api/sessions/" + sessionId + "/project-files" + mode);
    url.searchParams.set("path", path);
    if (offset !== undefined) url.searchParams.set("offset", String(offset));
    return route(new Request(url), url, context);
  };
  try {
    await mkdir(join(root, "nested"), { recursive: true });
    await writeFile(join(parent, "outside.txt"), "outside");
    await writeFile(join(root, "nested", "a #%.html"), "<script>sample</script>");
    await writeFile(join(root, "large.txt"), Buffer.alloc(512 * 1024 + 1));
    await writeFile(join(root, "binary"), Buffer.from([0, 255, 0]));
    await writeFile(join(root, "sample.png"), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (process.platform !== "win32") {
      await symlink(parent, join(root, "external"));
      await symlink(join(root, "nested"), join(root, "alias"));
      await expect(call("/preview", "external/outside.txt")).rejects.toMatchObject({ status: 404 });
      await expect(call("", "alias")).rejects.toMatchObject({ status: 404 });
    }

    const listing = await createRouter(registry)(
      new Request("http://localhost/api/sessions/example/project-files"),
    );
    expect(listing.status).toBe(200);
    expect(listing.headers.get("cache-control")).toBe("no-store");
    expect(await listing.json()).toEqual({
      entries: [
        { name: "nested", kind: "directory" },
        { name: "binary", kind: "file" },
        { name: "large.txt", kind: "file" },
        { name: "sample.png", kind: "file" },
      ],
      offset: 0,
      truncated: false,
    });
    expect(await (await call("", "nested"))!.json()).toEqual({
      entries: [{ name: "a #%.html", kind: "file" }],
      offset: 0,
      truncated: false,
    });
    expect(await (await call("", "", "example", localContext, 2))!.json()).toEqual({
      entries: [
        { name: "large.txt", kind: "file" },
        { name: "sample.png", kind: "file" },
      ],
      offset: 2,
      truncated: false,
    });
    await expect(call("", "", "example", localContext, -1)).rejects.toMatchObject({ status: 400 });
    expect(await (await call("/preview", "nested/a #%.html"))!.json()).toEqual({
      kind: "text",
      text: "<script>sample</script>",
    });
    expect(await (await call("/preview", "binary"))!.json()).toEqual({ kind: "unsupported" });
    expect(await (await call("/preview", "large.txt"))!.json()).toEqual({ kind: "too-large" });
    expect(await (await call("/preview", "sample.png"))!.json()).toEqual({ kind: "image" });
    const prefix = '{"value":"';
    const json =
      prefix + "a".repeat(64 * 1024 - prefix.length - 1) + "🌱" + "b".repeat(512 * 1024) + '"}';
    await writeFile(join(root, "large.json"), json);
    const pages: string[] = [];
    let offset: number | undefined = 0;
    do {
      const page: { kind: string; text: string; nextOffset?: number } = await (await call(
        "/preview",
        "large.json",
        "example",
        localContext,
        offset,
      ))!.json();
      expect(page.kind).toBe("text");
      expect(Buffer.byteLength(page.text)).toBeLessThanOrEqual(64 * 1024);
      pages.push(page.text);
      if (pages.length === 1) expect(page.nextOffset).toBe(64 * 1024 - 1);
      if (page.nextOffset !== undefined) expect(page.nextOffset).toBeGreaterThan(offset);
      offset = page.nextOffset;
    } while (offset !== undefined);
    expect(pages.join("")).toBe(json);
    await expect(
      call("/preview", "large.json", "example", localContext, Buffer.byteLength(json)),
    ).rejects.toMatchObject({ status: 416 });
    const image = (await call("/image", "sample.png"))!;
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(image.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await image.arrayBuffer()).byteLength).toBe(8);
    await expect(call("/image", "nested/a #%.html")).rejects.toMatchObject({ status: 404 });
    await expect(call("/preview", "../outside.txt")).rejects.toMatchObject({ status: 400 });
    await expect(call("/preview", "/outside.txt")).rejects.toMatchObject({ status: 400 });
    await expect(call("/preview", "..\\outside.txt")).rejects.toMatchObject({ status: 400 });
    await expect(call("", "", "standalone")).rejects.toMatchObject({ status: 404 });
    await expect(
      call("", "", "example", { remote: true, principal: "device" }),
    ).rejects.toMatchObject({ status: 403 });
    expect(allowsRemoteBusiness("/api/sessions/example/project-files/preview", "GET")).toBe(false);

    await mkdir(join(root, "nested", "unopened"));
    await writeFile(join(root, "nested", "unopened", "Sample.ts"), "example");
    await mkdir(join(root, "sample-folder"));
    await writeFile(join(root, "sample-folder", "unrelated.ts"), "sample appears only in content");
    const searchUrl = new URL("http://localhost/api/sessions/example/project-files/search");
    const router = createRouter(registry);
    searchUrl.searchParams.set("q", " SAMPLE ");
    const matches = await router(new Request(searchUrl));
    expect(matches.status).toBe(200);
    expect(await matches.json()).toEqual({
      paths: ["nested/unopened/Sample.ts", "sample.png", "sample-folder/unrelated.ts"],
      total: 3,
      truncated: false,
    });
    searchUrl.searchParams.set("q", "nested/unopened");
    expect(await (await router(new Request(searchUrl))).json()).toEqual({
      paths: ["nested/unopened/Sample.ts"],
      total: 1,
      truncated: false,
    });
    expect(allowsRemoteBusiness(searchUrl.pathname, "GET")).toBe(false);

    for (const [path, kind, mime] of [
      ["sound.m4a", "audio", "audio/mp4"],
      ["clip.mp4", "video", "video/mp4"],
    ] as const) {
      await writeFile(join(root, path), "0123456789");
      expect(await (await call("/preview", path))!.json()).toEqual({ kind });
      const url = new URL("http://localhost/api/sessions/example/project-files/media");
      url.searchParams.set("path", path);
      const head = await router(new Request(url, { method: "HEAD" }));
      expect(head.status).toBe(200);
      expect(head.headers.get("content-type")).toBe(mime);
      expect(head.headers.get("content-length")).toBe("10");
      expect(await head.text()).toBe("");
      const seek = await router(new Request(url, { headers: { Range: "bytes=4-6" } }));
      expect(seek.status).toBe(206);
      expect(seek.headers.get("content-range")).toBe("bytes 4-6/10");
      expect(await seek.text()).toBe("456");
    }
    await expect(call("/media", "sample.png")).rejects.toMatchObject({ status: 404 });
    await expect(call("/image", "clip.mp4")).rejects.toMatchObject({ status: 404 });
    await expect(call("/media", "../clip.mp4")).rejects.toMatchObject({ status: 400 });
    expect(allowsRemoteBusiness("/api/sessions/example/project-files/media", "GET")).toBe(false);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("local message links preview only the clicked file, including paths outside the project", async () => {
  const parent = await mkdtemp(join(tmpdir(), "loop-message-preview-"));
  const cwd = join(parent, "sample project");
  const controller = {
    workspaceId: "project",
    snapshot: {
      state: {
        messages: [
          {
            role: "assistant",
            content: [
              {
                type: "text",
                text: "See [file](../sample.txt#L2) and [source](src/file.ts#L30). [missing](missing/)",
              },
            ],
          },
        ],
      },
    },
  };
  const route = projectFileRoutes({
    get: async (id: string) => (id === "one" ? controller : { ...controller }),
    assertAvailable: vi.fn(),
    projects: { get: async () => ({ cwd }) },
  } as unknown as SessionRegistry);
  const call = (mode: string, source?: string, session = "one", context = localContext) => {
    const url = new URL("http://localhost/api/sessions/" + session + "/project-files/" + mode);
    return route(
      new Request(
        url,
        source
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(source),
            }
          : {},
      ),
      url,
      context,
    );
  };
  try {
    await mkdir(cwd);
    await mkdir(join(cwd, "src"));
    await writeFile(join(cwd, "src", "file.ts"), "export const value = 1;");
    const local = await (await call("open", "src/file.ts"))!.json();
    expect(local.path).toBe(await realpath(join(cwd, "src", "file.ts")));
    expect(await (await call("preview?link=" + local.id))!.json()).toEqual({
      kind: "text",
      text: "export const value = 1;",
    });
    await writeFile(join(parent, "sample.txt"), "one\ntwo");
    await expect(call("open", "unlisted")).rejects.toMatchObject({ status: 404 });
    await expect(call("open")).rejects.toMatchObject({ status: 405 });
    expect(allowsRemoteBusiness("/api/sessions/one/project-files/open", "POST")).toBe(false);
    const file = await (await call("open", "../sample.txt"))!.json();
    expect(file.path).toBe(await realpath(join(parent, "sample.txt")));
    const preview = "preview?link=" + file.id;
    expect(await (await call(preview))!.json()).toEqual({ kind: "text", text: "one\ntwo" });
    await expect(call(preview, undefined, "two")).rejects.toMatchObject({ status: 404 });
    const missing = await (await call("open", "missing/"))!.json();
    await expect(call("preview?link=" + missing.id)).rejects.toMatchObject({ status: 404 });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

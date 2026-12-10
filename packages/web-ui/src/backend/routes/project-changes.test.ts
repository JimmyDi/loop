import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { localContext } from "../http/business-context";
import { allowsRemoteBusiness } from "../remote-access/remote-policy";
import type { SessionRegistry } from "../session-registry";
import { projectChangesRoutes } from "./project-changes";

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Example",
      "-c",
      "user.email=example@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, stdio: "pipe" },
  );

test("project route lists uncommitted layers and loads only the requested diff", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "loop-changes-")));
  const project = join(root, "app");
  const registry = {
    get: async () => ({ workspaceId: "sample" }),
    projects: { get: async () => ({ cwd: project }) },
    assertAvailable: () => {},
  } as unknown as SessionRegistry;
  const route = projectChangesRoutes(registry);
  const listUrl = new URL("http://localhost/api/sessions/example/project-changes");
  const ask = async (url = listUrl) => (await route(new Request(url), url, localContext))!.json();
  const diff = (path: string, layer: string) =>
    ask(new URL(listUrl.pathname + "/diff?" + new URLSearchParams({ path, layer }), listUrl));
  const write = (path: string, data: string | Uint8Array) => writeFile(join(project, path), data);
  try {
    await mkdir(project);
    expect(await ask()).toEqual({ kind: "not-repository" });
    git(root, "init");
    await write(".gitattributes", "both.txt filter=fixture\n");
    await write("both.txt", "base\n");
    await write("delete.txt", "gone\n");
    await write("old.txt", "rename\n");
    git(root, "add", ".");
    git(root, "commit", "-m", "Fixture");
    expect(await ask()).toEqual({ kind: "ready", changes: [] });
    await write("both.txt", "base\nstaged\n");
    git(root, "add", "app/both.txt");
    await write("both.txt", "base\nstaged\nunstaged\n");
    git(root, "config", "filter.fixture.clean", "exit 1");
    git(root, "config", "filter.fixture.required", "true");
    await rm(join(project, "delete.txt"));
    git(root, "mv", "app/old.txt", "app/new.txt");
    await write("new file[1].txt", "hello\nthere");
    await write("binary.dat", new Uint8Array([0, 255]));
    await writeFile(join(root, "other.txt"), "outside\n");
    const result = await ask();
    expect(result.kind).toBe("ready");
    expect(result.changes).toHaveLength(6);
    expect(result.changes).toEqual(
      expect.arrayContaining([
        { path: "both.txt", layer: "staged", status: "M", additions: 1, deletions: 0 },
        { path: "both.txt", layer: "unstaged", status: "M", additions: 1, deletions: 0 },
        { path: "delete.txt", layer: "unstaged", status: "D", additions: 0, deletions: 1 },
        {
          path: "new.txt",
          previousPath: "old.txt",
          layer: "staged",
          status: "R",
          additions: 0,
          deletions: 0,
        },
        { path: "new file[1].txt", layer: "untracked", status: "?", additions: 2, deletions: 0 },
        { path: "binary.dat", layer: "untracked", status: "?", additions: null, deletions: null },
      ]),
    );
    expect((await diff("both.txt", "staged")).text).toContain("+staged");
    expect((await diff("both.txt", "unstaged")).text).toContain("+unstaged");
    expect((await diff("new.txt", "staged")).text).toContain("rename from old.txt");
    expect((await diff("new file[1].txt", "untracked")).text).toContain("+hello\n+there");
    expect(await diff("binary.dat", "untracked")).toEqual({ kind: "binary" });
    expect(await diff("../other.txt", "untracked")).toEqual({ kind: "unavailable" });
    expect(allowsRemoteBusiness(listUrl.pathname, "GET")).toBe(false);
    await expect(
      route(new Request(listUrl), listUrl, { remote: true, principal: "device" }),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

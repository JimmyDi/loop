import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { createReadTool, createTools } from "../tools";
import { PermissionPolicy } from "./policy";

test.each([".ssh", ".aws"])("read protects %s paths and aliases", async (name) => {
  const root = await mkdtemp(join(tmpdir(), "loop-read-policy-"));
  try {
    const workspace = join(root, "workspace");
    const directory = join(root, name);
    const target = join(directory, "nested", "fixture.txt");
    await mkdir(join(directory, "nested"), { recursive: true });
    await mkdir(workspace);
    await writeFile(target, "fixture");
    await symlink(directory, join(workspace, "alias"), "junction");
    const signal = new AbortController().signal;
    const read = createReadTool(workspace);
    for (const path of [
      target,
      join(root, name.toUpperCase(), "missing.txt"),
      "../" + name + "/nested/fixture.txt",
      join("alias", "nested", "fixture.txt"),
      join(directory, "missing.zip"),
    ]) {
      await expect(read.execute({ path }, signal)).rejects.toMatchObject({
        code: "PERMISSION_DENIED",
      });
    }

    const policy = new PermissionPolicy(workspace, { permissionPreset: "workspace-write" });
    const [managed] = createTools(workspace, ["read"], policy);
    await expect(managed.execute({ path: target }, signal)).rejects.toMatchObject({
      code: "PERMISSION_DENIED",
    });
    const ordinary = join(root, name + "-examples");
    await mkdir(ordinary);
    await writeFile(join(ordinary, "sample.txt"), "sample");
    await symlink(ordinary, join(workspace, name), "junction");
    await expect(read.execute({ path: join(name, "sample.txt") }, signal)).rejects.toMatchObject({
      code: "PERMISSION_DENIED",
    });
    await expect(read.execute({ path: join(ordinary, "sample.txt") }, signal)).resolves.toEqual([
      { type: "text", text: "sample" },
    ]);
    const similar = join(workspace, "x" + name.slice(1));
    await writeFile(similar, "ordinary");
    await expect(read.execute({ path: similar }, signal)).resolves.toEqual([
      { type: "text", text: "ordinary" },
    ]);
    const full = new PermissionPolicy(workspace, { permissionPreset: "danger-full-access" });
    await expect(
      createTools(workspace, ["read"], full)[0].execute({ path: target }, signal),
    ).resolves.toEqual([{ type: "text", text: "fixture" }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

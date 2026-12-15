import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { installerNames, readRelease } from "./sync-gitee.ts";

test("mirrors main and only published desktop builds", async () => {
  const workflow = async (name: string) =>
    parse(
      await readFile(new URL("../.github/workflows/" + name + ".yml", import.meta.url), "utf8"),
    );
  const mirror = await workflow("sync-gitee");
  expect(mirror.on.push.branches).toEqual(["main"]);
  expect(mirror.on.workflow_dispatch.inputs.tag.default).toBe("");
  expect(mirror.jobs.mirror["timeout-minutes"]).toBeGreaterThanOrEqual(240);
  expect(mirror.permissions).toEqual({ contents: "read" });
  expect(mirror.jobs.mirror.steps[0].with).toMatchObject({
    ref: "main",
    "fetch-depth": 0,
    "persist-credentials": false,
  });
  const { jobs } = await workflow("desktop");
  expect(jobs.gitee.needs).toBe("publish");
  expect(jobs.gitee.uses).toBe("./.github/workflows/sync-gitee.yml");
  expect(jobs.gitee.with.tag).toContain("needs.publish.outputs.tag");
  expect(jobs.publish.outputs.tag).toContain("steps.version.outputs.tag");
  const version = jobs.publish.steps.find((step: { id?: string }) => step.id === "version");
  expect(version.run).toContain("desktop-v");
});

test.each(["main", "desktop-stable", "v1.0.0-beta", "../v1.0.0", "voice-v1.0.0"])(
  "rejects %s",
  (tag) => {
    expect(() => installerNames(tag)).toThrow();
  },
);

test.each(["v1.0.0", "desktop-v1.0.0"])("checks published files and hashes for %s", async (tag) => {
  const directory = await mkdtemp(join(tmpdir(), "loop-mirror-test-"));
  try {
    const names = tag.startsWith("desktop")
      ? [
          "darwin-aarch64-Loop_1.0.0_aarch64.dmg",
          "darwin-x86_64-Loop_1.0.0_x64.dmg",
          "windows-x86_64-Loop_1.0.0_x64-setup.exe",
        ]
      : ["loop.tgz"];
    for (const name of names) await writeFile(join(directory, name), "abc");
    const hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    await writeFile(
      join(directory, "SHA256SUMS"),
      names.map((name) => hash + "  " + name).join("\n"),
    );
    const execute = (_command: string, args: string[]) =>
      args[1] === "view"
        ? JSON.stringify({ tagName: tag, body: "Notes", url: "https://example.com" })
        : "a".repeat(40);
    const release = await readRelease(tag, directory, execute);
    expect([...release.files.keys()]).toEqual([...names, "SHA256SUMS"]);
    expect(release.body).toContain("Notes");
    await writeFile(join(directory, names[0]), "bad");
    await expect(readRelease(tag, directory, execute)).rejects.toThrow("checksum");
    await expect(
      readRelease(tag, directory, () => JSON.stringify({ tagName: tag, isDraft: true })),
    ).rejects.toThrow("stable");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

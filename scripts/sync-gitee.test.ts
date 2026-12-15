import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { readRelease } from "./sync-gitee.ts";

test("mirrors main and only published desktop builds", async () => {
  const workflow = async (name: string) =>
    parse(
      await readFile(new URL("../.github/workflows/" + name + ".yml", import.meta.url), "utf8"),
    );
  const mirror = await workflow("sync-gitee");
  expect(mirror.on.push.branches).toEqual(["main"]);
  expect(mirror.on.workflow_dispatch.inputs.tag.default).toBe("");
  expect(mirror.jobs.mirror["timeout-minutes"]).toBe(30);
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
  (tag) =>
    expect(() =>
      readRelease(tag, () => {
        throw new Error("unexpected command");
      }),
    ).toThrow("Expected vX.Y.Z"),
);

test.each(["v1.0.0", "desktop-v1.0.0"])("reads only published metadata for %s", (tag) => {
  const commands: string[] = [];
  const execute = (command: string, args: string[]) => {
    commands.push([command, ...args].join(" "));
    return command === "gh"
      ? JSON.stringify({ tagName: tag, body: "Notes", url: "https://example.com" })
      : "a".repeat(40);
  };
  expect(readRelease(tag, execute)).toEqual({
    tag,
    commit: "a".repeat(40),
    name: tag,
    body: "Notes\n\n[GitHub Release](https://example.com)",
  });
  expect(commands).toEqual([
    "git rev-parse --verify refs/tags/" + tag + "^{commit}",
    "git merge-base --is-ancestor " + "a".repeat(40) + " HEAD",
    "gh release view " + tag + " --json tagName,name,body,isDraft,isPrerelease,url",
  ]);
});

test.each([{ isDraft: true }, { isPrerelease: true }, { tagName: "v2.0.0" }])(
  "rejects unavailable stable releases",
  (flags) => {
    expect(() =>
      readRelease("v1.0.0", () => JSON.stringify({ tagName: "v1.0.0", ...flags })),
    ).toThrow("stable");
  },
);

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parse } from "yaml";

const workflow = parse(
  readFileSync(new URL("../.github/workflows/knowledge-native.yml", import.meta.url), "utf8"),
);
const { prepare, models, engine, publish } = workflow.jobs;
const step = (id: string) => prepare.steps.find((entry: { id?: string }) => entry.id === id);
const tag = "knowledge-v1.2.3";

test("gates both builds, serializes publication and keeps write access in the publish job", () => {
  expect(workflow.on.push.branches).toEqual(["main"]);
  expect(workflow.on.push.tags).toEqual(["knowledge-v*"]);
  expect(workflow.on.push.paths).toContain(".github/workflows/knowledge-native.yml");
  expect(workflow.on.workflow_dispatch.inputs.release_tag.required).toBe(false);
  expect(workflow.concurrency).toEqual({
    group: "knowledge-assets-publication",
    "cancel-in-progress": false,
  });
  expect(prepare.steps[0].with["fetch-depth"]).toBe(0);
  expect(step("changes").run).toContain("knowledge-release-inputs.ts");
  expect(step("version").env.SHOULD_PUBLISH).toBe(prepare.outputs.should_publish);
  expect(prepare.outputs.should_publish).toBe("$" + "{{ steps.changes.outputs.should_publish }}");
  expect(models.needs).toEqual(["prepare"]);
  expect(engine.needs).toEqual(["prepare"]);
  expect(engine.strategy.matrix).toBe("$" + "{{ fromJSON(needs.prepare.outputs.matrix) }}");
  expect(step("targets").env.VOICE_RELEASE_TARGETS).toContain(
    "inputs.targets || 'darwin-arm64,darwin-x64,linux-arm64,linux-x64,win32-x64'",
  );
  expect(publish.needs).toEqual(["prepare", "models", "engine"]);
  expect(publish.if).toBe("needs.prepare.outputs.should_publish == 'true'");
  expect(workflow.permissions.contents).toBe("read");
  expect(publish.permissions.contents).toBe("write");
  expect(publish.steps.at(-1).env.KNOWLEDGE_RELEASE_TAG).toBe(
    "$" + "{{ needs.prepare.outputs.release_tag }}",
  );
});

// Execute the actual workflow shell with synthetic release metadata and no network access.
const exercise = (script: string, env: NodeJS.ProcessEnv) => {
  const cwd = mkdtempSync(join(tmpdir(), "knowledge-workflow-"));
  const output = join(cwd, "output");
  const log = join(cwd, "calls");
  try {
    writeFileSync(output, "");
    writeFileSync(log, "");
    mkdirSync(join(cwd, "release-assets"));
    writeFileSync(join(cwd, "release-assets", "model.onnx"), "synthetic");
    const mocks = [
      'node() { echo "$VERSION"; }',
      'git() { if [[ "$1" == show-ref ]]; then [[ -n "$EXISTING_TAG" ]]; else echo "$EXISTING_TAG"; fi; }',
      "gh() {",
      '  echo "$*" >> "$CALLS"',
      '  if [[ "$1" == api ]]; then',
      '    if [[ "$SCENARIO" == api-failure ]]; then exit 1; fi',
      '    echo "$RELEASES"',
      '  elif [[ "$2" == view ]]; then echo "$DRAFT_TARGET"',
      '  elif [[ "$2" == upload && "$SCENARIO" == upload-failure ]]; then exit 1',
      "  fi",
      "}",
    ];
    let succeeded = true;
    try {
      execFileSync("bash", ["-c", [...mocks, script].join("\n")], {
        cwd,
        stdio: "pipe",
        env: {
          PATH: process.env.PATH,
          GITHUB_OUTPUT: output,
          CALLS: log,
          GITHUB_REF_TYPE: "branch",
          GITHUB_REF_NAME: "main",
          GITHUB_SHA: "fixture",
          VERSION: "1.2.3",
          SHOULD_PUBLISH: "true",
          REQUESTED_TAG: "",
          EXISTING_TAG: "",
          GH_REPO: "example/loop",
          KNOWLEDGE_RELEASE_TAG: tag,
          SCENARIO: "",
          RELEASES: "[[]]",
          DRAFT_TARGET: "fixture",
          ...env,
        },
      });
    } catch {
      succeeded = false;
    }
    return {
      succeeded,
      output: readFileSync(output, "utf8").trim(),
      calls: readFileSync(log, "utf8").trim().split("\n").filter(Boolean),
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
};

const state = (draft: boolean) => JSON.stringify([[], [{ tag_name: tag, draft }]]);

test.skipIf(process.platform === "win32")("validates versions before starting builds", () => {
  const run = (env: NodeJS.ProcessEnv) => exercise(step("version").run, env);
  for (const env of [
    { VERSION: "1.0.0-beta" },
    { REQUESTED_TAG: "knowledge-v1.2.4" },
    { GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "knowledge-v1.0.0" },
    { RELEASES: state(false) },
    { SCENARIO: "api-failure" },
    { EXISTING_TAG: "other" },
  ]) {
    expect(run(env)).toMatchObject({ succeeded: false, output: "" });
  }
  const success = { succeeded: true, output: "release_tag=" + tag };
  expect(
    run({ GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: tag, EXISTING_TAG: "fixture" }),
  ).toMatchObject(success);
  expect(run({ RELEASES: state(true) })).toMatchObject(success);
  expect(run({ SHOULD_PUBLISH: "false", REQUESTED_TAG: tag, SCENARIO: "api-failure" })).toEqual({
    ...success,
    calls: [],
  });
});

test.skipIf(process.platform === "win32")(
  "publishes only complete drafts for this commit and never deletes tags",
  () => {
    const run = (env: NodeJS.ProcessEnv) => exercise(publish.steps.at(-1).run, env);
    for (const env of [
      { RELEASES: state(false) },
      { RELEASES: state(true), DRAFT_TARGET: "other" },
      { SCENARIO: "api-failure" },
    ]) {
      const result = run(env);
      expect(result.succeeded).toBe(false);
      expect(
        result.calls.every((call) => call.startsWith("api ") || call.startsWith("release view ")),
      ).toBe(true);
    }
    const failed = run({ SCENARIO: "upload-failure" });
    expect(failed.succeeded).toBe(false);
    expect(failed.calls.at(-1)).toContain("release upload");
    for (const env of [{}, { GITHUB_REF_TYPE: "tag" }, { RELEASES: state(true) }]) {
      const { succeeded, calls } = run(env);
      expect(succeeded).toBe(true);
      const create = calls.find((line) => line.startsWith("release create"));
      if (env.RELEASES) expect(create).toBeUndefined();
      else {
        expect(create).toContain("--target fixture");
        expect(create).toContain("--draft");
        expect(create?.includes("--verify-tag")).toBe(env.GITHUB_REF_TYPE === "tag");
      }
      expect(calls.slice(-3)).toEqual([
        "release upload " + tag + " --clobber -- model.onnx",
        "release upload " + tag + " --clobber -- SHA256SUMS",
        "release edit " + tag + " --title Loop knowledge " + tag + " --draft=false --latest=false",
      ]);
      expect(calls.some((line) => line.includes("delete"))).toBe(false);
    }
  },
);

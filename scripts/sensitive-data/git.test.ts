import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { deletedText } from "./git.ts";

test("isolates deletion contents without including file headers or additions", () => {
  const patch = [
    "diff --git a/example.txt b/example.txt",
    "--- a/example.txt",
    "+++ b/example.txt",
    "@@ -3,2 +3 @@",
    "---removed",
    "-second removed line",
    "+replacement",
    "diff --git a/other.txt b/other.txt",
    "--- a/other.txt",
  ].join("\n");
  expect(deletedText(patch).trim()).toBe("--removed\nsecond removed line");
});

test("scans PR and merge queue revisions and checks the npm tarball before upload", async () => {
  const workflow = parse(
    await readFile(new URL("../../.github/workflows/check.yml", import.meta.url), "utf8"),
  );
  expect(workflow.on).toHaveProperty("pull_request");
  expect(workflow.on).toHaveProperty("merge_group");
  const scanCommits = workflow.jobs.sensitive.steps.at(-1);
  expect(scanCommits.env.BASE_SHA).toContain("github.event.merge_group.base_sha");
  expect(scanCommits.env.HEAD_SHA).toContain("github.event.pull_request.head.sha");
  const steps: { run?: string; uses?: string }[] = workflow.jobs.verify.steps;
  const verify = steps.findIndex((step) => step.run === "pnpm verify:package loop.tgz");
  const scan = steps.findIndex((step) => step.run?.includes("check:sensitive --artifacts"));
  const upload = steps.findIndex((step) => step.uses?.startsWith("actions/upload-artifact@"));
  expect(verify).toBeGreaterThan(-1);
  expect(scan).toBeGreaterThan(verify);
  expect(upload).toBeGreaterThan(scan);
});

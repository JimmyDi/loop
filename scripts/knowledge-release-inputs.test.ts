import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

import { isReleaseInput, shouldPublish } from "./knowledge-release-inputs";

const core = "packages/coding-agent/src/core/";
const native = core + "knowledge/native/";
const catalog = core + "knowledge/catalog.ts";

test.each([
  [native + "src/main.rs", true],
  [native + "src/ocr.rs", true],
  [native + "Cargo.lock", true],
  [native + "prepare.ts", true],
  [native + "prepare.test.ts", false],
  [native + "nested/prepare.test.ts", false],
  [native + "README.md", false],
  [native + "THIRD_PARTY_LICENSES.md", true],
  [catalog, true],
  [core + "resources/file-integrity.ts", true],
  [core + "voice/native/licenses/onnxruntime.txt", true],
  [core + "voice/native/licenses/kokoro.txt", true],
  ["LICENSE", true],
  [core + "knowledge/library.ts", false],
  [core + "voice/native/build.ts", false],
  [".github/workflows/knowledge-native.yml", false],
  ["scripts/knowledge-release-inputs.ts", false],
] as const)("classifies release input %s", (path, expected) => {
  expect(isReleaseInput(path)).toBe(expected);
});

test("manual runs only build, tag pushes request publication and other branches do neither", () => {
  const tag = { GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "knowledge-v1.2.3" };
  expect(shouldPublish({ ...tag, GITHUB_EVENT_NAME: "workflow_dispatch" })).toBe(false);
  expect(shouldPublish({ ...tag, GITHUB_EVENT_NAME: "push" })).toBe(true);
  expect(
    shouldPublish({ ...tag, GITHUB_EVENT_NAME: "push", GITHUB_REF_NAME: "voice-v1.0.0" }),
  ).toBe(false);
  expect(shouldPublish({ GITHUB_EVENT_NAME: "push", GITHUB_REF_NAME: "other" })).toBe(false);
  expect(() => shouldPublish({ GITHUB_EVENT_NAME: "push", GITHUB_REF_NAME: "main" })).toThrow();
});

test("checks a complete main push including renames, deletions and catalog inputs", () => {
  const cwd = mkdtempSync(join(import.meta.dirname, ".knowledge-inputs-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const write = (file: string, data: string) => {
    mkdirSync(join(cwd, file, ".."), { recursive: true });
    writeFileSync(join(cwd, file), data);
  };
  const commit = () => {
    git("add", ".");
    git("commit", "-qm", "Synthetic change");
    return git("rev-parse", "HEAD");
  };
  const check = (before: string, after: string) => {
    const output = join(cwd, ".git", "output");
    writeFileSync(output, "");
    execFileSync(
      process.execPath,
      ["--import", "tsx", join(import.meta.dirname, "knowledge-release-inputs.ts")],
      {
        cwd,
        env: {
          ...process.env,
          GITHUB_OUTPUT: output,
          GITHUB_EVENT_NAME: "push",
          GITHUB_REF_TYPE: "branch",
          GITHUB_REF_NAME: "main",
          BEFORE_SHA: before,
          AFTER_SHA: after,
        },
        stdio: "pipe",
      },
    );
    return readFileSync(output, "utf8").trim();
  };
  try {
    git("init", "--quiet");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    git("config", "commit.gpgsign", "false");
    const source =
      'export const components = [{ name: "Model A", files: ["model.onnx"] }] as const;' +
      'export const ocrComponents = [{name:"OCR A",files:["det.onnx"]}] as const;';
    write(catalog, source);
    write(native + "src/main.rs", "initial");
    const initial = commit();
    expect(check("0".repeat(40), initial)).toBe("should_publish=true");
    write(catalog, source.replace("Model A", "Model B").replace("OCR A", "OCR B"));
    write(".github/workflows/knowledge-native.yml", "workflow");
    const renamed = commit();
    expect(check(initial, renamed)).toBe("should_publish=false");
    write(catalog, source.replace("model.onnx", "new.onnx"));
    const changed = commit();
    expect(check(renamed, changed)).toBe("should_publish=true");
    renameSync(join(cwd, native, "src/main.rs"), join(cwd, "moved.rs"));
    commit();
    write("unrelated.txt", "another commit");
    const after = commit();
    expect(check(changed, after)).toBe("should_publish=true");
    write(native + "Cargo.lock", "engine inputs");
    const added = commit();
    rmSync(join(cwd, native, "Cargo.lock"));
    const removed = commit();
    expect(check(added, removed)).toBe("should_publish=true");
    expect(check(after, removed)).toBe("should_publish=false");
    expect(() => check("1".repeat(40), after)).toThrow();
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

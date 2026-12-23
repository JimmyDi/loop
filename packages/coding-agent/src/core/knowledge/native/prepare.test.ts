import { execFileSync } from "node:child_process";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "vitest";
import { hashFile } from "../../resources/file-integrity";
import { executable, version } from "../catalog";

test("packages an engine descriptor matching the installer and rejects mistagged releases", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".prepare-"));
  try {
    const binary = join(dir, "input");
    await writeFile(binary, "engine");
    const run = (tag: string) =>
      execFileSync(
        process.execPath,
        ["--import", "tsx", join(import.meta.dirname, "prepare.ts"), "engine", dir, binary],
        { env: { ...process.env, GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: tag }, stdio: "pipe" },
      );
    expect(() => run("knowledge-v0.invalid")).toThrow();
    run("knowledge-v" + version);
    const descriptor = JSON.parse(await readFile(join(dir, executable + ".json"), "utf8"));
    expect(descriptor).toEqual({ path: executable, bytes: 6, sha256: await hashFile(binary) });
    expect(await hashFile(join(dir, executable))).toBe(descriptor.sha256);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

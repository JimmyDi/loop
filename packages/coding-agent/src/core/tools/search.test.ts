import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import { createSearchTool } from "./search";
import { createTools } from "./index";

let fixture: string;
let cwd: string;

beforeEach(async () => {
  fixture = await mkdtemp(join(tmpdir(), "loop-search-test-"));
  cwd = join(fixture, "workspace");
  await mkdir(join(cwd, "src"), { recursive: true });
});

afterEach(async () => {
  await rm(fixture, { recursive: true, force: true });
});

const search = async (args: Record<string, unknown>, signal = new AbortController().signal) => {
  const [result] = await createSearchTool(cwd).execute(args, signal);
  if (result?.type !== "text") throw new Error("Expected search text");
  return JSON.parse(result.text);
};

test("defaults to literal matches and keeps repository ignores with a scoped glob", async () => {
  await mkdir(join(cwd, ".git"));
  await writeFile(join(cwd, ".gitignore"), "/src/ignored.ts\n");
  await writeFile(join(cwd, "src/main.ts"), "axb\na.b\n");
  await writeFile(join(cwd, "src/ignored.ts"), "a.b\n");
  await writeFile(join(cwd, "src/example.txt"), "a.b\n");
  expect(createTools(cwd).map((tool) => tool.name)).toContain("search");
  expect(createTools(cwd, ["read"]).map((tool) => tool.name)).toEqual(["read"]);
  expect(await search({ query: "a.b", path: "src", glob: "*.ts" })).toEqual({
    status: "complete",
    matches: [{ path: "src/main.ts", line: 2, text: "a.b" }],
  });
  expect(await search({ query: "a.b", path: "src/main.ts", regex: true, limit: 1 })).toEqual({
    status: "limit_reached",
    matches: [{ path: "src/main.ts", line: 1, text: "axb" }],
  });
  expect(await search({ query: "-e" })).toEqual({ status: "complete", matches: [] });
  await expect(search({ query: "[", regex: true })).rejects.toThrow(
    "Invalid search regular expression",
  );
});

test("stays inside the workspace and accepts cancellation", async () => {
  const outside = join(fixture, "outside.txt");
  await writeFile(outside, "outside\n");
  await expect(search({ query: "outside", path: "../outside.txt" })).rejects.toThrow(/within/);
  await expect(search({ query: "outside", path: outside })).rejects.toThrow(/relative/);
  if (process.platform !== "win32") {
    await symlink(outside, join(cwd, "outside-link.txt"));
    await expect(search({ query: "outside", path: "outside-link.txt" })).rejects.toThrow(
      /outside the workspace/,
    );
    expect(await search({ query: "outside" })).toEqual({ status: "complete", matches: [] });
  }
  const controller = new AbortController();
  controller.abort(new Error("Cancelled search"));
  await expect(search({ query: "outside" }, controller.signal)).rejects.toThrow("Cancelled search");
});

test("bounds previews and total result size for very frequent matches", async () => {
  const line = "needle " + "字".repeat(600);
  await writeFile(join(cwd, "large.txt"), (line + "\n").repeat(1000));
  const result = await search({ query: "needle" });
  expect(result.status).toBe("limit_reached");
  expect(result.matches.length).toBeGreaterThan(0);
  expect(result.matches.length).toBeLessThan(100);
  expect(result.matches[0].text).toBe(line.slice(0, 400) + " [... omitted end of long line]");
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(50 * 1024);
});

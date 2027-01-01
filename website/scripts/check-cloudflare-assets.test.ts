// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { checkAssets, checkSizes } from "./check-cloudflare-assets.ts";

const directory = mkdtempSync(join(tmpdir(), "loop-website-"));
afterEach(() => rmSync(directory, { recursive: true, force: true }));

test("accepts the Free limits and rejects one more file", () => {
  const sizes = Array(20_000).fill(25 * 1024 * 1024);
  expect(() => checkSizes(sizes)).not.toThrow();
  expect(() => checkSizes([...sizes, 1])).toThrow(/20,000/);
});

test("checks nested files and rejects a file one byte over 25 MiB", () => {
  mkdirSync(join(directory, "assets"), { recursive: true });
  const file = join(directory, "assets", "large.bin");
  writeFileSync(file, "");
  truncateSync(file, 25 * 1024 * 1024 + 1);
  expect(() => checkAssets(directory)).toThrow(/25 MiB/);
});

test("rejects an empty output and links", () => {
  mkdirSync(directory, { recursive: true });
  expect(() => checkAssets(directory)).toThrow(/empty/);
  symlinkSync(directory, join(directory, "nested"), "junction");
  expect(() => checkAssets(directory)).toThrow(/link/);
});

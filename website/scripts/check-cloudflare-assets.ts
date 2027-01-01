import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const checkSizes = (sizes: number[]): void => {
  if (!sizes.length) throw new Error("Cloudflare asset directory is empty");
  if (sizes.length > 20_000) throw new Error("Cloudflare Free allows at most 20,000 files");
  if (sizes.some((size) => size > 25 * 1024 * 1024)) {
    throw new Error("Cloudflare static files must be at most 25 MiB each");
  }
};

export const checkAssets = (directory: string): void => {
  const sizes: number[] = [];
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error("Unexpected link or special file in website assets");
    sizes.push(statSync(join(entry.parentPath, entry.name)).size);
  }
  checkSizes(sizes);
};

if (import.meta.main) checkAssets(fileURLToPath(new URL("../dist/", import.meta.url)));

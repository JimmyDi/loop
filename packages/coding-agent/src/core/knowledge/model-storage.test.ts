import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { hashFile } from "../resources/file-integrity";
import { installedDirectory, modelVersions, platform } from "./catalog";
import { reuseAsset } from "./model-storage";

test("upgrades reuse verified files across installations and ignore corrupt or partial copies", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".upgrade-"));
  try {
    const search = installedDirectory(dir);
    expect(search).toBe(join(dir, "knowledge", "models", "1.0.0", platform));
    const ocr = installedDirectory(dir, "ocr");
    expect(ocr).toContain(join("ocr", modelVersions.ocr));
    const stage = ocr + ".partial";
    for (const root of [search, ocr, stage]) await mkdir(root, { recursive: true });
    const path = "engine";
    await writeFile(join(search, path), "new");
    await writeFile(join(ocr, path), "old");
    await writeFile(join(stage, path), "bad");
    const asset = { path, bytes: 3, sha256: await hashFile(join(search, path)) };
    expect(await reuseAsset(stage, asset, [ocr])).toBe(false);
    expect(await reuseAsset(stage, asset, [ocr, search])).toBe(true);
    expect(await readFile(join(stage, path), "utf8")).toBe("new");
    expect(await readFile(join(ocr, path), "utf8")).toBe("old");
    expect(await reuseAsset(stage, asset, [])).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

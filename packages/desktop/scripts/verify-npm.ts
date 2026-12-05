import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { strict as assert } from "node:assert";

import { isDesktopDistributionPath } from "./npm-distribution-path";

const root = resolve(import.meta.dirname, "../../..");
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
assert.ok(!Object.keys(manifest.dependencies).some((name) => /tauri|electron|desktop/.test(name)));
const distribution = join(root, "dist");
let bytes = 0;
const inspect = async (directory: string): Promise<void> => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    const path = relative(distribution, file).split(sep).join("/");
    assert.ok(
      !isDesktopDistributionPath(path),
      "Desktop asset leaked into npm distribution: " + path,
    );
    if (entry.isDirectory()) await inspect(file);
    else {
      bytes += (await stat(file)).size;
      if (entry.name.endsWith(".js")) {
        const source = await readFile(file, "utf8");
        assert.ok(
          !source.includes("/__desktop/") && !source.includes("tauri-plugin-updater"),
          "Desktop implementation leaked into npm bundle",
        );
      }
    }
  }
};
await inspect(distribution);
console.log("npm compiled distribution bytes: " + bytes + "; desktop assets and dependencies: 0");

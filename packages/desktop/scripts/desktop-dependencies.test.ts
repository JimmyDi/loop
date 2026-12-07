import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { copyDesktopDependencies } from "./desktop-dependencies";

test("copies conflicting runtime dependency versions and tolerates missing optional packages", async () => {
  const root = await mkdtemp(join(tmpdir(), "loop-desktop-dependencies-"));
  const source = join(root, "source");
  const output = join(root, "output");
  const install = async (parent: string, name: string, manifest: object) => {
    const directory = join(parent, "node_modules", name);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "package.json"), JSON.stringify({ name, ...manifest }));
    return directory;
  };
  const version = async (parent: string, name: string) =>
    JSON.parse(await readFile(join(parent, "node_modules", name, "package.json"), "utf8")).version;
  try {
    const first = await install(source, "first", {
      version: "1.0.0",
      dependencies: { shared: "1.0.0" },
      optionalDependencies: { unavailable: "1.0.0" },
    });
    const second = await install(source, "second", {
      version: "1.0.0",
      dependencies: { shared: "2.0.0" },
    });
    await install(first, "shared", { version: "1.0.0" });
    await install(second, "shared", { version: "2.0.0" });

    await copyDesktopDependencies(output, [
      { name: "first", from: source },
      { name: "second", from: source },
    ]);
    await expect(version(output, "shared")).resolves.toBe("1.0.0");
    await expect(version(join(output, "node_modules/second"), "shared")).resolves.toBe("2.0.0");
    await expect(
      copyDesktopDependencies(output, [{ name: "required", from: source }]),
    ).rejects.toThrow("Missing dependency required");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

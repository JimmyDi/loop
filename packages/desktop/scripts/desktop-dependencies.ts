import { cp, mkdir, readFile, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

export const resolveDesktopRipgrep = (output: string): string => {
  const require = createRequire(join(output, "package.json"));
  const { rgPath } = require("@vscode/ripgrep") as typeof import("@vscode/ripgrep");
  const packagedPath = relative(output, rgPath);
  if (isAbsolute(packagedPath) || !packagedPath.startsWith("node_modules" + sep)) {
    throw new Error("Ripgrep must resolve inside the desktop bundle");
  }
  return rgPath;
};

export const copyDesktopDependencies = async (
  output: string,
  dependencies: { name: string; from: string }[],
) => {
  // Materialize a self-contained dependency graph using the workspace lockfile resolutions.
  const installed = new Map<string, string>();
  const copyDependency = async (
    name: string,
    from: string,
    destination: string,
    ancestors = new Map<string, string>(),
  ): Promise<void> => {
    let directory = from;
    let source: string;
    while (true) {
      try {
        source = await realpath(join(directory, "node_modules", name));
        break;
      } catch {
        const parent = dirname(directory);
        if (parent === directory) throw new Error("Missing dependency " + name);
        directory = parent;
      }
    }
    const info = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
    if (ancestors.get(name) === info.version) return;
    const nextAncestors = new Map(ancestors).set(name, info.version);
    const rootTarget = join(output, "node_modules", name);
    const target =
      installed.has(rootTarget) && installed.get(rootTarget) !== info.version
        ? join(destination, "node_modules", name)
        : rootTarget;
    if (installed.get(target) === info.version) return;
    installed.set(target, info.version);
    await mkdir(dirname(target), { recursive: true });
    await cp(source, target, {
      recursive: true,
      filter: (path) => !path.startsWith(join(source, "node_modules")),
    });
    for (const dependency of Object.keys(info.dependencies ?? {}))
      await copyDependency(dependency, source, target, nextAncestors);
    for (const dependency of Object.keys(info.optionalDependencies ?? {})) {
      try {
        await copyDependency(dependency, source, target, nextAncestors);
      } catch {
        /* Optional platform packages may be absent. */
      }
    }
  };
  for (const { name, from } of dependencies) await copyDependency(name, from, output);
};

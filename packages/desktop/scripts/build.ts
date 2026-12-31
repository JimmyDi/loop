import { cp, mkdir, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { build as bundle } from "tsdown";
import { build as vite } from "vite";

import { buildBrowserPageScripts } from "./browser-page-build";
import { copyDesktopDependencies, resolveDesktopRipgrep } from "./desktop-dependencies";
import { ensureDesktopIcons } from "./desktop-icons";

const root = resolve(import.meta.dirname, "../../..");
const desktop = join(root, "packages/desktop");
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const updaterUrl = process.env.LOOP_UPDATER_URL;
const updaterKey = process.env.LOOP_UPDATER_PUBLIC_KEY;
if (!!updaterUrl !== !!updaterKey)
  throw new Error("Configure both updater URL and verification key");
if (updaterUrl && !updaterUrl.startsWith("https://")) throw new Error("The updater requires HTTPS");
const config = {
  version: manifest.version,
  ...(updaterUrl && updaterKey
    ? {
        bundle: { createUpdaterArtifacts: true },
        plugins: {
          updater: {
            endpoints: [updaterUrl],
            pubkey: updaterKey,
            windows: { installMode: "passive" },
          },
        },
      }
    : {}),
};
const packageFile = join(desktop, "package.json");
const packageJson = JSON.parse(await readFile(packageFile, "utf8"));
if (packageJson.version !== manifest.version) {
  packageJson.version = manifest.version;
  await writeFile(packageFile, JSON.stringify(packageJson, null, 2) + "\n");
}
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error("Run desktop builds with pnpm");
const output = join(desktop, "dist");
await rm(output, { recursive: true, force: true });
await bundle({
  config: false,
  entry: {
    backend: join(desktop, "src/backend.ts"),
    "chromium-guardian": join(desktop, "src/chromium-guardian.ts"),
    "diagnostics-worker": join(
      root,
      "packages/coding-agent/src/core/diagnostics/diagnostics-worker.ts",
    ),
  },
  outDir: output,
  clean: false,
  platform: "node",
  target: "node24",
  format: "esm",
  fixedExtension: false,
  inputOptions: { resolve: { conditionNames: ["loop-source"] } },
  deps: {
    alwaysBundle: [/^@loop\//],
    neverBundle: [...Object.keys(manifest.dependencies), "playwright-core", "vite"],
  },
  sourcemap: false,
});
await vite({
  configFile: join(root, "packages/web-ui/vite.config.ts"),
  configLoader: "runner",
  plugins: [
    {
      name: "desktop-entry",
      transform(code, id) {
        if (id.endsWith("/frontend/main.tsx")) return code.replace("startPwa();", "");
      },
    },
  ],
  build: { outDir: join(output, "web"), emptyOutDir: true },
});
const page = join(output, "web/index.html");
let html = await readFile(page, "utf8");
html = html.replace(/<link[^>]+rel="manifest"[^>]*>/g, "");
html = html.replace("</head>", '<link rel="stylesheet" href="/__desktop/client.css"></head>');
html = html.replace("</body>", '<script type="module" src="/__desktop/client.js"></script></body>');
await writeFile(page, html);
await vite({
  configFile: false,
  build: {
    outDir: join(output, "web"),
    emptyOutDir: false,
    lib: {
      entry: join(desktop, "src/client.ts"),
      formats: ["es"],
      fileName: () => "client.js",
      cssFileName: "client",
    },
  },
});
await writeFile(
  join(output, "package.json"),
  JSON.stringify({ type: "module", version: manifest.version }),
);
await copyDesktopDependencies(output, [
  ...Object.keys(manifest.dependencies).map((name) => ({ name, from: root })),
  { name: "playwright-core", from: desktop },
]);
execFileSync(resolveDesktopRipgrep(output), ["--version"], { stdio: "ignore", windowsHide: true });
await buildBrowserPageScripts(join(output, "browser-scripts"));
await cp(join(root, "LICENSE"), join(output, "LICENSE"));
const licenseFile = join(dirname(process.execPath), "../LICENSE");
try {
  await cp(licenseFile, join(output, "NODE-LICENSE"));
} catch {
  execFileSync(
    "curl",
    [
      "--fail",
      "--location",
      "--retry",
      "3",
      "--max-time",
      "60",
      "https://raw.githubusercontent.com/nodejs/node/v" + process.versions.node + "/LICENSE",
      "--output",
      join(output, "NODE-LICENSE"),
    ],
    { stdio: "inherit" },
  );
}
const cargo = join(desktop, "src-tauri/Cargo.toml");
const cargoSource = await readFile(cargo, "utf8");
const updatedCargo = cargoSource.replace(
  /^version = ".*"$/m,
  'version = "' + manifest.version + '"',
);
if (updatedCargo !== cargoSource) await writeFile(cargo, updatedCargo);
const runtime = join(output, "runtime");
const lockfile = join(desktop, "src-tauri/Cargo.lock");
const lockSource = await readFile(lockfile, "utf8");
const updatedLock = lockSource.replace(
  /(\[\[package\]\]\nname = "loop-desktop"\nversion = )"[^"]+"/,
  '$1"' + manifest.version + '"',
);
if (updatedLock !== lockSource) await writeFile(lockfile, updatedLock);
await mkdir(runtime);
await cp(process.execPath, join(runtime, process.platform === "win32" ? "node.exe" : "node"));
if (process.platform !== "win32") await chmod(join(runtime, "node"), 0o755);
await mkdir(join(desktop, ".tools"), { recursive: true });
await writeFile(join(desktop, ".tools/tauri-build.json"), JSON.stringify(config, null, 2));
await ensureDesktopIcons(desktop, pnpm);
console.log("Desktop resources built for " + process.platform + "-" + process.arch);

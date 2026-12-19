import { execFileSync } from "node:child_process";
import { loadEnvFile } from "node:process";
import { resolve } from "node:path";

import { watchBrowserPageScripts } from "./browser-page-watch";
import { runDevelopmentApp } from "./development-native";
import { ensureDesktopIcons } from "./desktop-icons";

try {
  loadEnvFile(resolve(import.meta.dirname, "../../../.env"));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error("Run through pnpm desktop:dev");
const desktop = resolve(import.meta.dirname, "..");
const sideBySide = process.argv.includes("--side-by-side");
await ensureDesktopIcons(desktop, pnpm);
execFileSync(process.execPath, [pnpm, "--filter", "@loop/web-ui", "build:frontend"], {
  cwd: resolve(desktop, "../.."),
  stdio: "inherit",
});

const closeBrowserWatcher = await watchBrowserPageScripts(
  resolve(desktop, ".tools/browser-scripts"),
);
try {
  await runDevelopmentApp(desktop, sideBySide);
} finally {
  await closeBrowserWatcher();
}

import { expect, test } from "vitest";

import { isDesktopDistributionPath } from "./npm-distribution-path";

test.each([
  "web/assets/desktop-browser-Ab_23-de.js",
  "web/assets/desktop-terminal-Ab_23-de.js",
  "web/assets/main-Ab_23-de.js",
])("accepts the shared web distribution asset %s", (path) => {
  expect(isDesktopDistributionPath(path)).toBe(false);
});

test.each([
  "desktop-browser-Ab_23-de.js",
  "desktop-terminal-Ab_23-de.js",
  "web/assets/desktop-browser-Ab_23-de.wasm",
  "web/assets/desktop-terminal-Ab_23-de.wasm",
  "web/assets/desktop-client-Ab_23-de.js",
  "web/assets/tauri-updater-Ab_23-de.js",
  "web/Loop.exe",
  "web/Loop.dmg",
])("flags the desktop distribution path %s", (path) => {
  expect(isDesktopDistributionPath(path)).toBe(true);
});

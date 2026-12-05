import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { BrowserSettings } from "@loop/web-ui";

const defaultSettings: BrowserSettings = { mode: "webview", autoSwitch: true };

export const readBrowserFile = async (file: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
};

export const writeBrowserFile = async (file: string, data: unknown) => {
  const temp = file + "." + randomUUID();
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  try {
    await writeFile(temp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
};

export const browserSettingsFile = (data: string) => join(data, "browser-settings.json");

export const readBrowserSettings = async (data: string): Promise<BrowserSettings> => {
  const saved = (await readBrowserFile(browserSettingsFile(data))) as
    | Partial<BrowserSettings>
    | undefined;
  return {
    mode: saved?.mode === "headless" ? "headless" : defaultSettings.mode,
    autoSwitch:
      typeof saved?.autoSwitch === "boolean" ? saved.autoSwitch : defaultSettings.autoSwitch,
  };
};

export const browserProfileFile = (data: string, id: string) =>
  join(data, "browser-profiles", createHash("sha256").update(id).digest("hex") + ".json");

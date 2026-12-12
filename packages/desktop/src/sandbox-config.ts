import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BrowserSettings, SandboxBrowserConfig } from "@loop/web-ui";

export type ResolvedSandboxConnection = {
  baseUrl: string;
  token: string;
};

const normalizeBaseUrl = (raw: string): string | undefined => {
  const parsed = URL.parse(raw.trim());
  if (!parsed || !["http:", "https:"].includes(parsed.protocol)) return undefined;
  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/mcp")) pathname = pathname.slice(0, -4);
  return `${parsed.origin}${pathname}`;
};

const readJsonSafe = async (filePath: string): Promise<Record<string, unknown> | undefined> => {
  try {
    const parsed = JSON.parse(await readFile(filePath, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

export const sanitizeBrowserSettings = (settings: BrowserSettings): BrowserSettings => {
  if (!settings.sandbox) return settings;
  return {
    ...settings,
    sandbox: {
      url: settings.sandbox.url,
      hasToken: Boolean(settings.sandbox.token || settings.sandbox.hasToken),
    },
  };
};

export const mergeSandboxSettings = (
  previous: SandboxBrowserConfig | undefined,
  next: SandboxBrowserConfig | undefined,
): SandboxBrowserConfig | undefined => {
  if (!next) return previous;
  const token =
    next.token === undefined ? previous?.token : next.token.trim() ? next.token.trim() : undefined;
  return {
    url: next.url.trim(),
    ...(token ? { token } : {}),
  };
};

export const resolveSandboxConnection = async (
  configured?: SandboxBrowserConfig,
): Promise<ResolvedSandboxConnection> => {
  let rawUrl = configured?.url?.trim() || process.env.LOOP_SANDBOX_URL?.trim() || "";
  let token = configured?.token?.trim() || process.env.LOOP_SANDBOX_TOKEN?.trim() || "";

  if (!rawUrl || !token) {
    const agentDir = process.env.LOOP_DATA_DIR || join(homedir(), ".loop");
    const conn = await readJsonSafe(join(agentDir, "sandbox-connection.json"));
    if (!rawUrl && typeof conn?.url === "string") rawUrl = conn.url;
    if (!token && typeof conn?.token === "string") token = conn.token;
  }

  if (!token) {
    const candidates = [
      process.env.LOOP_SANDBOX_CREDENTIALS_FILE,
      join(homedir(), ".loop-sandbox", "credentials.json"),
      join(process.cwd(), "..", "loop-sandbox", ".loop-sandbox", "credentials.json"),
    ].filter((value): value is string => Boolean(value));
    for (const candidate of candidates) {
      const creds = await readJsonSafe(candidate);
      if (typeof creds?.token === "string" && creds.token.trim()) {
        token = creds.token.trim();
        break;
      }
    }
  }

  const baseUrl = normalizeBaseUrl(rawUrl || "http://127.0.0.1:8080");
  if (!baseUrl) throw new Error("Invalid Loop Sandbox URL. Check Settings → Browser.");
  return { baseUrl, token };
};

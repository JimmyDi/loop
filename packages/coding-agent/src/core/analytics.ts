import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

type Surface = "cli" | "web" | "desktop";
type Run = "success" | "error" | "cancelled";
type Save = "saved" | "invalid" | "failed";

const destination = () => {
  const value = process.env.LOOP_ANALYTICS_ORIGIN;
  if (process.env.LOOP_ANALYTICS !== "1" || process.env.DO_NOT_TRACK === "1" || !value) return;
  const url = new URL(value);
  if (
    url.origin !== value ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    return;
  return url.origin;
};

let release: string | undefined;
const minorRelease = () => {
  for (const file of ["../package.json", "../../../../package.json", "../../../package.json"]) {
    try {
      const info = JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
      if (info.name === "@loop-harness/loop")
        return /^([0-9]+[.][0-9]+)[.]/.exec(info.version)?.[1] ?? "0.0";
    } catch {
      /* Bundled and source layouts differ. */
    }
  }
  return "0.0";
};

const submit = async (surface: Surface, entry: Record<string, string>): Promise<void> => {
  try {
    const origin = destination();
    if (!origin || !["cli", "web", "desktop"].includes(surface)) return;
    const body = JSON.stringify({
      schema: 1,
      batch_id: randomUUID(),
      surface,
      release: (release ??= minorRelease()),
      counts: [{ ...entry, count: 1 }],
    });
    const headers = { "Content-Type": "application/json" };
    const options: RequestInit = {
      method: "POST",
      body,
      headers,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    };
    const grant = await fetch(origin + "/v1/guest/app", options);
    if (!grant.ok) return;
    const { token, expires_in } = await grant.json();
    if (
      destination() !== origin ||
      expires_in !== 60 ||
      typeof token !== "string" ||
      !/^[0-9]{1,20}[.][a-f0-9]{64}$/.test(token)
    )
      return;
    await fetch(origin + "/v1/app", {
      ...options,
      headers: { ...headers, Authorization: "Bearer " + token },
    });
  } catch {
    /* Best effort. Never log credentials or affect a run. */
  }
};

export const reportRun = async (surface: Surface, result: Run, ms: number) => {
  if (!["success", "error", "cancelled"].includes(result)) return;
  const duration =
    ms < 5000 ? "lt_5s" : ms < 30000 ? "5_30s" : ms < 120000 ? "30_120s" : "gte_120s";
  await submit(surface, { event: "app.run_finished", result, duration });
};

export const reportProviderSave = async (
  surface: "web" | "desktop",
  action: "create" | "edit",
  result: Save,
) => {
  if (!["create", "edit"].includes(action) || !["saved", "invalid", "failed"].includes(result))
    return;
  await submit(surface, { event: "app.provider_save", action, result });
};

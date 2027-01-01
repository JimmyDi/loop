import { challenge } from "./analytics-challenge";

const preference = "loop.site.analytics";
const changed = "loop:analytics-consent";
const pending = new Set<AbortController>();
type Action = "repository" | "menu" | "copied" | "manual" | "mac_arm" | "mac_intel" | "win_x64";
type Destination = "installer" | "releases";
let record: ((action: Action, destination?: Destination) => void) | undefined;

export const configured = () => {
  const origin = import.meta.env.VITE_ANALYTICS_ORIGIN;
  const key = import.meta.env.VITE_ANALYTICS_SITE_KEY;
  try {
    if (
      !origin ||
      !key ||
      typeof window === "undefined" ||
      navigator.doNotTrack === "1" ||
      (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl
    )
      return;
    const url = new URL(origin);
    if (origin === url.origin && url.protocol === "https:") return { origin, key };
  } catch {
    return;
  }
};

export const consent = () => {
  try {
    return !!configured() && sessionStorage.getItem(preference) === "yes";
  } catch {
    return false;
  }
};

export const optIn = (allow: boolean) => {
  if (!allow) for (const controller of pending) controller.abort();
  try {
    if (allow && configured()) sessionStorage.setItem(preference, "yes");
    else sessionStorage.removeItem(preference);
  } catch {
    return;
  }
  window.dispatchEvent(new Event(changed));
};

export const siteAction = (action: Action, destination?: Destination) =>
  record?.(action, destination);

const send = async (origin: string, proof: string, body: string) => {
  const controller = new AbortController();
  pending.add(controller);
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const headers = { "Content-Type": "application/json" };
    const options: RequestInit = {
      method: "POST",
      body,
      keepalive: true,
      referrerPolicy: "no-referrer",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    };
    const res = await fetch(origin + "/v1/guest/site", {
      ...options,
      headers: { ...headers, "X-Loop-Challenge": proof },
    });
    if (!res.ok) return;
    const { token, expires_in } = await res.json();
    if (
      !consent() ||
      controller.signal.aborted ||
      expires_in !== 60 ||
      typeof token !== "string" ||
      !/^[0-9]{1,20}[.][a-f0-9]{64}$/.test(token)
    )
      return;
    await fetch(origin + "/v1/site", {
      ...options,
      headers: { ...headers, Authorization: "Bearer " + token },
    });
  } catch {
    /* A blocked challenge or network failure must never block navigation. */
  } finally {
    clearTimeout(timeout);
    pending.delete(controller);
  }
};

const category = (path: string) =>
  path === "blog/"
    ? "blog"
    : path.startsWith("blog/")
      ? "article"
      : path.startsWith("docs/")
        ? "docs"
        : path.startsWith("changelog/")
          ? "changelog"
          : "home";

export const beginPage = (path: string, language: "zh" | "en", prepare = challenge) => {
  let end: ((flush: boolean) => void) | undefined;
  const begin = () => {
    end?.(false);
    const config = configured();
    if (!config || !consent()) return;
    const page = category(path);
    const summary = {
      schema: 1,
      event: "site.page_summary",
      page,
      language,
      menu_opened: false,
      copy: "none",
      repository_opened: false,
      target: "none",
      destination: "none",
    };
    let proof = "";
    const dispose = prepare(config.key, (value) => {
      proof = value;
    });
    record = (action, destination) => {
      if (action === "repository") summary.repository_opened = true;
      else if (page !== "home") return;
      else if (action === "menu") summary.menu_opened = true;
      else if (action === "copied" || action === "manual") summary.copy = action;
      else if (destination) {
        summary.target = action;
        summary.destination = destination;
        summary.menu_opened = true;
      }
    };
    const timer = setTimeout(() => end?.(true), 30_000);
    end = (flush) => {
      clearTimeout(timer);
      end = undefined;
      record = undefined;
      if (flush && proof && consent() && typeof globalThis.crypto?.randomUUID === "function")
        void send(
          config.origin,
          proof,
          JSON.stringify({ ...summary, batch_id: crypto.randomUUID() }),
        );
      dispose();
    };
  };
  const flush = () => end?.(true);
  const visibility = () => {
    if (document.visibilityState === "hidden") flush();
  };
  begin();
  window.addEventListener(changed, begin);
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", visibility);
  return () => {
    window.removeEventListener(changed, begin);
    window.removeEventListener("pagehide", flush);
    document.removeEventListener("visibilitychange", visibility);
    flush();
  };
};

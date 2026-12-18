import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type {
  BrowserSettings,
  BrowserTransport,
  HeadlessBrowserSession,
  SandboxDesktopHost,
  SandboxDesktopStatus,
} from "@loop/web-ui";

import { readBrowserPageSource } from "./browser-page-source";
import { website } from "./headless-page";
import { type EchoLease, SandboxEchoClient, SandboxRequestError } from "./sandbox-client";
import { resolveSandboxConnection } from "./sandbox-config";
import { inspectPngColor } from "./screenshot-color";

type SandboxEntry = {
  sessionId: string;
  workspaceId: string | null;
  prompt?: string;
  promptMessageIndex?: number;
  sandboxId: string;
  generation: number;
  executionId: string;
  client: SandboxEchoClient;
  agentLease?: EchoLease;
  humanLease?: EchoLease;
  humanWaiters: Set<() => void>;
  status: HeadlessBrowserSession["status"];
  closesAt?: number;
  timer?: ReturnType<typeof setTimeout>;
  tabs: Array<{ id: string; site?: string }>;
  executing: boolean;
  resizing?: Promise<void>;
  lastVerifiedAt: number;
  lastAction?: SandboxDesktopStatus["lastAction"];
  lastNavigationMs?: number;
  lastPage?: { origin: string; address: string };
};

type BrowserRequest = Parameters<BrowserTransport>[0];

type SandboxHostOptions = {
  idleMs?: number;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
};

const defaultIdleMs = 5 * 60_000;
const defaultProbeIntervalMs = 3_000;
const defaultProbeTimeoutMs = 2_000;

export const createSandboxDesktopHost = (
  scripts: string,
  getSettings: () => BrowserSettings,
  allowed: (url: URL) => boolean,
  options: SandboxHostOptions = {},
) => {
  const idleMs = options.idleMs ?? defaultIdleMs;
  const probeIntervalMs = options.probeIntervalMs ?? defaultProbeIntervalMs;
  const probeTimeoutMs = options.probeTimeoutMs ?? defaultProbeTimeoutMs;
  const entries = new Map<string, SandboxEntry>();
  let probing: Promise<void> | undefined;

  const stopTimer = (entry: SandboxEntry) => {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.closesAt = undefined;
  };

  const dropEntry = (sessionId: string) => {
    const entry = entries.get(sessionId);
    if (!entry) return;
    stopTimer(entry);
    entry.agentLease = undefined;
    entry.humanLease = undefined;
    for (const wake of [...entry.humanWaiters]) {
      entry.humanWaiters.delete(wake);
      wake();
    }
    entries.delete(sessionId);
  };

  const startTimer = (entry: SandboxEntry) => {
    if (entry.timer || entry.executing || entry.humanLease) return;
    entry.status = "idle";
    entry.closesAt = Date.now() + idleMs;
    entry.timer = setTimeout(() => {
      if (entries.get(entry.sessionId) !== entry) return;
      if (entry.executing || entry.humanLease) {
        stopTimer(entry);
        return;
      }
      void closeSession(entry.sessionId).catch(() => {});
    }, idleMs);
    entry.timer.unref();
  };

  const syncHealth = () => {
    if (!entries.size || probing) return;
    const now = Date.now();
    const grouped = new Map<
      string,
      { client: SandboxEchoClient; sandboxId: string; entries: SandboxEntry[] }
    >();
    for (const entry of entries.values()) {
      if (entry.executing || now - entry.lastVerifiedAt < probeIntervalMs) continue;
      const key = `${entry.client.baseUrl}|${entry.sandboxId}`;
      const existing = grouped.get(key);
      if (existing) existing.entries.push(entry);
      else grouped.set(key, { client: entry.client, sandboxId: entry.sandboxId, entries: [entry] });
    }
    if (!grouped.size) return;
    probing = Promise.allSettled(
      [...grouped.values()].map(async ({ client, sandboxId, entries: group }) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), probeTimeoutMs);
        timeout.unref();
        let alive = false;
        try {
          const computer = await client.getComputer(sandboxId, controller.signal);
          alive = computer.state === "running" || computer.state === "starting";
        } catch {
          alive = false;
        } finally {
          clearTimeout(timeout);
        }
        const checkedAt = Date.now();
        for (const entry of group) {
          if (entries.get(entry.sessionId) !== entry) continue;
          if (alive) {
            entry.lastVerifiedAt = checkedAt;
          } else if (!entry.executing) {
            dropEntry(entry.sessionId);
          }
        }
      }),
    )
      .then(() => {})
      .finally(() => {
        probing = undefined;
      });
  };

  const toStatus = (entry: SandboxEntry): SandboxDesktopStatus => ({
    sessionId: entry.sessionId,
    sandboxId: entry.sandboxId,
    state: entry.status === "error" ? "error" : "running",
    controller: entry.humanLease ? "human" : entry.agentLease ? "agent" : "none",
    lastAction: entry.lastAction,
    lastNavigationMs: entry.lastNavigationMs,
    leaseExpiresAt: (entry.humanLease ?? entry.agentLease)?.expires_at,
  });

  const waitWhileHumanControls = async (entry: SandboxEntry, signal: AbortSignal) => {
    while (entry.humanLease) {
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        };
        const onAbort = () => {
          entry.humanWaiters.delete(wake);
          reject(signal.reason);
        };
        entry.humanWaiters.add(wake);
        signal.addEventListener("abort", onAbort, { once: true });
      });
    }
  };

  const ensureEntry = async (
    sessionId: string,
    workspaceId: string | null,
    prompt: string | undefined,
    promptMessageIndex: number | undefined,
    signal: AbortSignal,
  ): Promise<SandboxEntry> => {
    const existing = entries.get(sessionId);
    if (existing) {
      existing.prompt = prompt ?? existing.prompt;
      existing.promptMessageIndex = promptMessageIndex ?? existing.promptMessageIndex;
      return existing;
    }
    const connection = await resolveSandboxConnection(getSettings().sandbox);
    const client = new SandboxEchoClient(connection);
    const scopeKey = workspaceId ? `workspace:${workspaceId}` : `session:${sessionId}`;
    const computer = await client.ensureDesktopComputer(scopeKey, signal);
    await client.bindConversation(computer.sandbox_id, sessionId, signal);
    const entry: SandboxEntry = {
      sessionId,
      workspaceId,
      prompt,
      promptMessageIndex,
      sandboxId: computer.sandbox_id,
      generation: computer.generation,
      executionId: "loop-" + randomUUID().replace(/-/g, "").slice(0, 16),
      client,
      humanWaiters: new Set(),
      status: "running",
      tabs: [],
      executing: false,
      lastVerifiedAt: Date.now(),
    };
    entries.set(sessionId, entry);
    return entry;
  };

  const isRecoverableDesktopError = (error: unknown) => {
    if (!(error instanceof Error)) return false;
    return /Running desktop required|Desktop lease missing or expired|Sandbox is not running|generation/i.test(
      error.message,
    );
  };

  const recoverEntry = async (entry: SandboxEntry, signal: AbortSignal) => {
    entry.agentLease = undefined;
    const scopeKey = entry.workspaceId
      ? `workspace:${entry.workspaceId}`
      : `session:${entry.sessionId}`;
    let computer;
    try {
      computer = await entry.client.startComputer(entry.sandboxId, signal);
    } catch (error) {
      if (!(error instanceof SandboxRequestError) || error.status !== 404) throw error;
      computer = await entry.client.ensureDesktopComputer(scopeKey, signal);
    }
    entry.lastPage = undefined;
    entry.sandboxId = computer.sandbox_id;
    entry.generation = computer.generation;
    await entry.client.bindConversation(entry.sandboxId, entry.sessionId, signal);
    entry.lastVerifiedAt = Date.now();
    entry.status = entry.humanLease ? "takeover" : "running";
  };

  const leaseBusy = (error: unknown) =>
    error instanceof Error && /Desktop is already controlled/i.test(error.message);

  const ensureAgentLease = async (entry: SandboxEntry, signal: AbortSignal): Promise<string> => {
    await waitWhileHumanControls(entry, signal);
    const now = Date.now() / 1000;
    if (!entry.agentLease || entry.agentLease.expires_at - now < 30) {
      for (let attempt = 0; ; attempt++) {
        try {
          entry.agentLease = await entry.client.acquireLease(
            entry.sandboxId,
            entry.executionId,
            "agent",
            180,
            signal,
          );
          break;
        } catch (error) {
          if (leaseBusy(error) && attempt < 4) {
            // A different viewer may be finishing a short resize on this computer.
            await delay(250 * (attempt + 1), undefined, { signal });
            await waitWhileHumanControls(entry, signal);
            continue;
          }
          if (attempt || !isRecoverableDesktopError(error)) throw error;
          await recoverEntry(entry, signal);
        }
      }
    }
    return entry.agentLease.lease_id;
  };

  const releaseAgentLease = async (entry: SandboxEntry) => {
    if (!entry.agentLease) return;
    const leaseId = entry.agentLease.lease_id;
    entry.agentLease = undefined;
    await entry.client
      .releaseLease(entry.sandboxId, leaseId, AbortSignal.timeout(2000))
      .catch(() => {});
  };

  const runBrowser = async (
    entry: SandboxEntry,
    request: BrowserRequest,
    signal: AbortSignal,
  ): Promise<unknown> => {
    const { operation } = request;
    if (operation === "availability") throw new Error("Invalid sandbox browser operation");
    let leaseId = await ensureAgentLease(entry, signal);
    const exec = async (args: Record<string, unknown>) => {
      try {
        return await entry.client.operation(
          "browser",
          entry.sandboxId,
          entry.generation,
          entry.sessionId,
          entry.executionId,
          leaseId,
          args,
          signal,
        );
      } catch (error) {
        if (!isRecoverableDesktopError(error)) throw error;
        await recoverEntry(entry, signal);
        leaseId = await ensureAgentLease(entry, signal);
        return await entry.client.operation(
          "browser",
          entry.sandboxId,
          entry.generation,
          entry.sessionId,
          entry.executionId,
          leaseId,
          args,
          signal,
        );
      }
    };

    if (operation === "list") {
      const res = await exec({ action: "list_tabs" });
      const rawTabs = Array.isArray(res.tabs)
        ? (res.tabs as Array<{ id: string; url: string }>)
        : [];
      const tabs = rawTabs.filter((item) => Boolean(website(item.url)));
      entry.tabs = tabs.map((item) => ({ id: item.id, site: new URL(item.url).host }));
      return { tabs };
    }
    if (operation === "select" || operation === "close") {
      const tabId = request.tabId;
      if (!tabId) throw new Error("A browser tab ID is required");
      const res = await exec({
        action: operation === "select" ? "select_tab" : "close_tab",
        tab_id: tabId,
      });
      const selectedUrl = typeof res.url === "string" ? website(res.url) : undefined;
      entry.lastPage =
        operation === "select" && selectedUrl && allowed(selectedUrl)
          ? { origin: selectedUrl.origin, address: selectedUrl.href }
          : undefined;
      return operation === "close" ? { closed: tabId } : { selected: tabId };
    }
    if (operation === "open") {
      const address = website(request.url);
      if (!address || !allowed(address)) throw new Error("This address cannot open in Sandbox");
      const res = await exec({
        action: "open",
        url: address.href,
        new_tab: Boolean(request.newTab),
        timeout_ms: 20_000,
      });
      const openedUrl = typeof res.url === "string" ? website(res.url) : address;
      entry.lastPage =
        openedUrl && allowed(openedUrl)
          ? { origin: openedUrl.origin, address: openedUrl.href }
          : undefined;
      return { opened: address.href };
    }
    if (operation === "chooseFiles" || operation === "fileSelection")
      throw new Error("Use setFiles or dropFiles in Sandbox Desktop.");
    if (operation === "focusPointer") return {};
    if (operation === "zoom")
      throw new Error(
        "Page zoom is only needed in the built-in WebView. Sandbox Desktop already renders a full desktop viewport.",
      );

    const inspectPage = async () => {
      const inspected = await exec({ action: "inspect" });
      const rawUrl = typeof inspected.url === "string" ? inspected.url : "";
      const address = website(rawUrl);
      if (!address || !allowed(address)) throw new Error("Browser page is not ready");
      const tab = "browser-" + String(inspected.tab_id ?? "active");
      entry.lastPage = { origin: address.origin, address: address.href };
      return { tab, origin: address.origin, href: address.href };
    };

    if (operation === "inspect") {
      const { tab, origin, href } = await inspectPage();
      return { tab, origin, address: href };
    }
    if (operation === "reload") {
      await inspectPage();
      const res = await exec({ action: "reload", timeout_ms: 15_000 });
      const reloadedUrl = typeof res.url === "string" ? website(res.url) : undefined;
      if (reloadedUrl && allowed(reloadedUrl)) {
        entry.lastPage = { origin: reloadedUrl.origin, address: reloadedUrl.href };
      }
      return { performed: "reload" };
    }
    if (operation === "screenshot") {
      const current = await inspectPage();
      const target = "expected" in request ? request.expected : undefined;
      if (target && (target.tab !== current.tab || target.address !== current.href))
        throw new Error("Browser tab or site changed. Take a new screenshot.");
      const binding = {
        url: current.href,
        ...(current.tab !== "browser-active" && { tab_id: current.tab.slice(8) }),
      };
      const capture = await exec({
        action: "screenshot",
        ...binding,
        image_format: "jpeg",
        quality: 75,
        timeout_ms: 10_000,
      });
      const data = String(capture.base64 ?? "");
      if (!request.color) return { data };
      const lossless = await exec({
        action: "screenshot",
        ...binding,
        image_format: "png",
        timeout_ms: 10_000,
      });
      const png = Buffer.from(String(lossless.base64 ?? ""), "base64");
      const visual = inspectPngColor(png, request.color, request.point);
      return { data, visual };
    }

    const expected: Record<string, unknown> | undefined =
      "expected" in request ? request.expected : undefined;
    const expectedOrigin =
      expected && typeof expected.origin === "string" ? expected.origin : undefined;
    const expectedAddress =
      expected && typeof expected.address === "string" ? website(expected.address) : undefined;
    const observing = operation === "snapshot" || operation === "find" || operation === "query";

    let pageTarget: { origin: string; address: string };
    if (
      observing &&
      entry.lastPage &&
      (!expectedOrigin || entry.lastPage.origin === expectedOrigin)
    ) {
      pageTarget = entry.lastPage;
    } else if (expectedAddress && allowed(expectedAddress)) {
      pageTarget = { origin: expectedAddress.origin, address: expectedAddress.href };
    } else {
      const inspected = await inspectPage();
      pageTarget = { origin: inspected.origin, address: inspected.href };
    }

    const changed = () => new Error("Browser tab or site changed. Take a new snapshot.");
    if (expectedOrigin && pageTarget.origin !== expectedOrigin) throw changed();
    const source = await readBrowserPageSource(scripts, operation);
    signal.throwIfAborted();
    const evalTimeoutMs = operation === "setFiles" || operation === "dropFiles" ? 30_000 : 10_000;
    const runEvaluate = async (target: { origin: string; address: string }) => {
      const argsJson = JSON.stringify({
        ...request,
        origin: target.origin,
        address: target.address,
      });
      const evaluated = await exec({
        action: "evaluate",
        ...(typeof expected?.tab === "string" &&
          expected.tab.startsWith("browser-") &&
          expected.tab !== "browser-active" && { tab_id: expected.tab.slice(8) }),
        script: `(${source})(${argsJson})`,
        timeout_ms: evalTimeoutMs,
      });
      const actualUrl = typeof evaluated.url === "string" ? website(evaluated.url) : undefined;
      if (
        observing &&
        ((actualUrl && actualUrl.origin !== target.origin) ||
          (typeof expected?.tab === "string" &&
            typeof evaluated.tab_id === "string" &&
            expected.tab !== "browser-" + evaluated.tab_id))
      ) {
        entry.lastPage = undefined;
        throw changed();
      }
      if (actualUrl) {
        if (!allowed(actualUrl)) throw new Error("Browser page is not ready");
        entry.lastPage = { origin: actualUrl.origin, address: actualUrl.href };
      }
      return { evaluated, actualUrl };
    };

    let { evaluated, actualUrl } = await runEvaluate(pageTarget);
    let result = evaluated.value as Record<string, unknown> | undefined;
    if (
      observing &&
      result?.ok === true &&
      result.value &&
      typeof result.value === "object" &&
      (result.value as { waitingFor?: unknown }).waitingFor === "same-site navigation" &&
      actualUrl &&
      actualUrl.origin === pageTarget.origin &&
      actualUrl.href !== pageTarget.address
    ) {
      pageTarget = { origin: actualUrl.origin, address: actualUrl.href };
      ({ evaluated, actualUrl } = await runEvaluate(pageTarget));
      result = evaluated.value as Record<string, unknown> | undefined;
    }
    if (!result || typeof result !== "object") throw new Error("Invalid browser response");
    if (
      observing &&
      (result.error === "Browser page changed" ||
        (result.value as { waitingFor?: string } | undefined)?.waitingFor ===
          "same-site navigation")
    ) {
      const current = await inspectPage();
      if (current.origin !== pageTarget.origin || (expected?.tab && expected.tab !== current.tab)) {
        throw changed();
      }
      return { waitingFor: "same-site navigation" };
    }
    if (typeof result.error === "string") throw new Error(result.error);
    if (result.ok !== true || !("value" in result))
      throw new Error("Browser page did not return a result");
    if (operation === "hover" || operation === "clickAt") {
      const point = result.value as { x?: number; y?: number } | null;
      if (!point || typeof point.x !== "number" || typeof point.y !== "number")
        throw new Error("Invalid browser pointer position");
      await exec({
        action: operation === "clickAt" ? "mouse_click" : "mouse_move",
        url: pageTarget.address,
        ...(typeof evaluated.tab_id === "string" && { tab_id: evaluated.tab_id }),
        x: point.x,
        y: point.y,
      });
      return { performed: operation };
    }
    return result.value;
  };

  const sandboxDesktop: SandboxDesktopHost = {
    async resize(sessionId, width, height, theme) {
      const entry = entries.get(sessionId);
      if (!entry) return "unavailable";
      if (entry.resizing || (entry.executing && !entry.humanLease)) return "busy";
      const resize = async () => {
        const signal = AbortSignal.timeout(8000);
        const existing = entry.humanLease;
        const lease =
          existing ??
          (await entry.client.acquireLease(
            entry.sandboxId,
            entry.executionId,
            "agent",
            15,
            signal,
          ));
        try {
          const apply = (mode?: "light" | "dark") =>
            entry.client.operation(
              "desktop",
              entry.sandboxId,
              entry.generation,
              sessionId,
              lease.holder,
              lease.lease_id,
              { action: "resize", width, height, theme: mode },
              signal,
            );
          const result = await apply(theme).catch((error: unknown) => {
            // Older controllers only accept dimensions.
            if (theme && error instanceof Error && error.message === "Invalid operation arguments")
              return apply();
            throw error;
          });
          if (result.width !== width || result.height !== height)
            throw new Error("Display size unavailable");
        } finally {
          if (!existing)
            await entry.client
              .releaseLease(entry.sandboxId, lease.lease_id, AbortSignal.timeout(2000))
              .catch(() => {});
        }
      };
      const pending = resize();
      entry.resizing = pending.catch(() => {});
      try {
        await pending;
        return "applied";
      } catch (error) {
        if (leaseBusy(error)) return "busy";
        if (isRecoverableDesktopError(error) && !entry.humanLease) {
          try {
            await recoverEntry(entry, AbortSignal.timeout(5000));
            return "busy";
          } catch {
            return "unavailable";
          }
        }
        return "unavailable";
      } finally {
        entry.resizing = undefined;
      }
    },
    async status(sessionId) {
      const entry = entries.get(sessionId);
      return entry ? toStatus(entry) : null;
    },
    async takeControl(sessionId) {
      const entry = entries.get(sessionId);
      if (!entry) throw new Error("Sandbox desktop session not found");
      if (entry.resizing) await entry.resizing;
      stopTimer(entry);
      await releaseAgentLease(entry);
      const signal = new AbortController().signal;
      try {
        entry.humanLease = await entry.client.acquireLease(
          entry.sandboxId,
          "human-" + sessionId,
          "human",
          600,
          signal,
        );
      } catch (error) {
        if (!isRecoverableDesktopError(error)) throw error;
        await recoverEntry(entry, signal);
        entry.humanLease = await entry.client.acquireLease(
          entry.sandboxId,
          "human-" + sessionId,
          "human",
          600,
          signal,
        );
      }
      entry.lastVerifiedAt = Date.now();
      entry.status = "takeover";
      return toStatus(entry);
    },
    async releaseControl(sessionId) {
      const entry = entries.get(sessionId);
      if (!entry) throw new Error("Sandbox desktop session not found");
      if (entry.resizing) await entry.resizing;
      if (entry.humanLease) {
        const leaseId = entry.humanLease.lease_id;
        entry.humanLease = undefined;
        await entry.client.releaseLease(entry.sandboxId, leaseId).catch(() => {});
      }
      entry.status = entry.executing ? "running" : "idle";
      if (!entry.executing && entry.humanWaiters.size === 0) startTimer(entry);
      for (const wake of [...entry.humanWaiters]) {
        entry.humanWaiters.delete(wake);
        wake();
      }
      return toStatus(entry);
    },
    async proxyAsset(sessionId, assetPath) {
      const entry = entries.get(sessionId);
      if (!entry) throw new Error("Sandbox desktop session not found");
      return entry.client.proxyAsset(entry.sandboxId, assetPath);
    },
    async openStream(sessionId, mode) {
      const entry = entries.get(sessionId);
      if (!entry) throw new Error("Sandbox desktop session not found");
      if (mode === "control") {
        if (!entry.humanLease) await sandboxDesktop.takeControl(sessionId);
        const authPayload: Record<string, string> = {
          token: entry.client.token,
          lease_id: entry.humanLease!.lease_id,
        };
        return { upstreamUrl: entry.client.streamUrl(entry.sandboxId), authPayload };
      }
      const computer = await entry.client.getComputer(entry.sandboxId).catch(() => undefined);
      if (computer && computer.state !== "running") {
        await recoverEntry(entry, new AbortController().signal);
      }
      const authPayload: Record<string, string> = {
        token: entry.client.token,
        mode: "watch",
      };
      return { upstreamUrl: entry.client.streamUrl(entry.sandboxId), authPayload };
    },
  };

  const closeSession = async (sessionId: string) => {
    const entry = entries.get(sessionId);
    if (!entry) return;
    const humanLeaseId = entry.humanLease?.lease_id;
    const agentLeaseId = entry.agentLease?.lease_id;
    dropEntry(sessionId);
    if (humanLeaseId) {
      await entry.client.releaseLease(entry.sandboxId, humanLeaseId).catch(() => {});
    }
    if (agentLeaseId) {
      await entry.client.releaseLease(entry.sandboxId, agentLeaseId).catch(() => {});
    }
  };

  return {
    sandboxDesktop,
    has(sessionId: string) {
      return entries.has(sessionId);
    },
    async execute(
      sessionId: string,
      workspaceId: string | null,
      prompt: string | undefined,
      promptMessageIndex: number | undefined,
      request: BrowserRequest,
      signal: AbortSignal,
    ) {
      const entry = await ensureEntry(sessionId, workspaceId, prompt, promptMessageIndex, signal);
      stopTimer(entry);
      entry.executing = true;
      entry.status = entry.humanLease ? "takeover" : "running";
      try {
        if (entry.resizing) await entry.resizing;
        const start = performance.now();
        const result = await runBrowser(entry, request, signal);
        const durationMs = Math.round(performance.now() - start);
        entry.lastAction = { name: request.operation, durationMs };
        if (request.operation === "open" || request.operation === "reload")
          entry.lastNavigationMs = durationMs;
        entry.lastVerifiedAt = Date.now();
        return result;
      } catch (error) {
        if (!signal.aborted && error instanceof TypeError) {
          dropEntry(sessionId);
        }
        throw error;
      } finally {
        // A shared computer should not stay locked while the agent is thinking.
        await releaseAgentLease(entry);
        entry.executing = false;
        if (entries.get(sessionId) === entry && !entry.humanLease && entry.status === "running") {
          entry.status = "idle";
        }
      }
    },
    taskSettled(sessionId: string) {
      const entry = entries.get(sessionId);
      if (!entry) return;
      void releaseAgentLease(entry);
      if (!entry.humanLease) startTimer(entry);
    },
    sessions(): HeadlessBrowserSession[] {
      syncHealth();
      return [...entries.values()].map((entry) => ({
        id: entry.sessionId,
        workspaceId: entry.workspaceId,
        engine: "sandbox",
        sandboxId: entry.sandboxId,
        controller: entry.humanLease ? "human" : entry.agentLease ? "agent" : "none",
        prompt: entry.prompt,
        promptMessageIndex: entry.promptMessageIndex,
        tabs: entry.tabs.length,
        tabDetails: entry.tabs,
        status: entry.status,
        ...(entry.closesAt !== undefined ? { closesAt: entry.closesAt } : {}),
      }));
    },
    closeIdleSessions() {
      for (const entry of [...entries.values()]) {
        if (entry.executing || entry.humanLease) continue;
        void closeSession(entry.sessionId).catch(() => {});
      }
    },
    closeSession,
    async shutdown() {
      await Promise.allSettled([...entries.keys()].map((id) => closeSession(id)));
    },
  };
};

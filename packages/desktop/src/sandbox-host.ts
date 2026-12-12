import { randomUUID } from "node:crypto";
import type {
  BrowserSettings,
  BrowserTransport,
  HeadlessBrowserSession,
  SandboxDesktopHost,
  SandboxDesktopStatus,
} from "@loop/web-ui";

import { readBrowserPageSource } from "./browser-page-source";
import { website } from "./headless-page";
import { type EchoLease, SandboxEchoClient } from "./sandbox-client";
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
  tabs: Array<{ id: string; site?: string }>;
  executing: boolean;
  lastPage?: { origin: string; address: string };
};

type BrowserRequest = Parameters<BrowserTransport>[0];

export const createSandboxDesktopHost = (
  scripts: string,
  getSettings: () => BrowserSettings,
  allowed: (url: URL) => boolean,
) => {
  const entries = new Map<string, SandboxEntry>();

  const toStatus = (entry: SandboxEntry): SandboxDesktopStatus => ({
    sessionId: entry.sessionId,
    sandboxId: entry.sandboxId,
    state: entry.status === "error" ? "error" : "running",
    controller: entry.humanLease ? "human" : entry.agentLease ? "agent" : "none",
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
    } catch {
      computer = await entry.client.ensureDesktopComputer(scopeKey, signal);
    }
    entry.sandboxId = computer.sandbox_id;
    entry.generation = computer.generation;
    await entry.client.bindConversation(entry.sandboxId, entry.sessionId, signal);
    entry.status = entry.humanLease ? "takeover" : "running";
  };

  const ensureAgentLease = async (entry: SandboxEntry, signal: AbortSignal): Promise<string> => {
    await waitWhileHumanControls(entry, signal);
    const now = Date.now() / 1000;
    if (!entry.agentLease || entry.agentLease.expires_at - now < 30) {
      try {
        entry.agentLease = await entry.client.acquireLease(
          entry.sandboxId,
          entry.executionId,
          "agent",
          180,
          signal,
        );
      } catch (error) {
        if (!isRecoverableDesktopError(error)) throw error;
        await recoverEntry(entry, signal);
        entry.agentLease = await entry.client.acquireLease(
          entry.sandboxId,
          entry.executionId,
          "agent",
          180,
          signal,
        );
      }
    }
    return entry.agentLease.lease_id;
  };

  const releaseAgentLease = async (entry: SandboxEntry) => {
    if (!entry.agentLease) return;
    const leaseId = entry.agentLease.lease_id;
    entry.agentLease = undefined;
    await entry.client.releaseLease(entry.sandboxId, leaseId).catch(() => {});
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
        return await entry.client.browserOperation(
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
        return await entry.client.browserOperation(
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
      await inspectPage();
      const capture = await exec({
        action: "screenshot",
        image_format: "jpeg",
        quality: 75,
        timeout_ms: 10_000,
      });
      const data = String(capture.base64 ?? "");
      if (!request.color) return { data };
      const lossless = await exec({
        action: "screenshot",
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
        script: `(${source})(${argsJson})`,
        timeout_ms: evalTimeoutMs,
      });
      const actualUrl = typeof evaluated.url === "string" ? website(evaluated.url) : undefined;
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
    if (typeof result.error === "string") throw new Error(result.error);
    if (result.ok !== true || !("value" in result))
      throw new Error("Browser page did not return a result");
    if (operation === "hover" || operation === "clickAt") {
      const point = result.value as { x?: number; y?: number } | null;
      if (!point || typeof point.x !== "number" || typeof point.y !== "number")
        throw new Error("Invalid browser pointer position");
      await exec({
        action: operation === "clickAt" ? "mouse_click" : "mouse_move",
        x: point.x,
        y: point.y,
      });
      return { performed: operation };
    }
    return result.value;
  };

  const sandboxDesktop: SandboxDesktopHost = {
    async status(sessionId) {
      const entry = entries.get(sessionId);
      return entry ? toStatus(entry) : null;
    },
    async takeControl(sessionId) {
      const entry = entries.get(sessionId);
      if (!entry) throw new Error("Sandbox desktop session not found");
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
      entry.status = "takeover";
      return toStatus(entry);
    },
    async releaseControl(sessionId) {
      const entry = entries.get(sessionId);
      if (!entry) throw new Error("Sandbox desktop session not found");
      if (entry.humanLease) {
        const leaseId = entry.humanLease.lease_id;
        entry.humanLease = undefined;
        await entry.client.releaseLease(entry.sandboxId, leaseId).catch(() => {});
      }
      entry.status = entry.executing ? "running" : "idle";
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
      entry.executing = true;
      entry.status = entry.humanLease ? "takeover" : "running";
      try {
        return await runBrowser(entry, request, signal);
      } finally {
        entry.executing = false;
        if (!entry.humanLease && entry.status === "running") entry.status = "idle";
      }
    },
    taskSettled(sessionId: string) {
      const entry = entries.get(sessionId);
      if (!entry) return;
      void releaseAgentLease(entry);
      if (!entry.humanLease) entry.status = "idle";
    },
    sessions(): HeadlessBrowserSession[] {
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
      }));
    },
    async closeSession(sessionId: string) {
      const entry = entries.get(sessionId);
      if (!entry) return;
      await sandboxDesktop.releaseControl(sessionId).catch(() => {});
      await releaseAgentLease(entry);
      entries.delete(sessionId);
    },
    async shutdown() {
      await Promise.allSettled([...entries.keys()].map((id) => this.closeSession(id)));
    },
  };
};

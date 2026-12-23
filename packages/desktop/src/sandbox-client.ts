import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import type { ResolvedSandboxConnection } from "./sandbox-config";

export type EchoComputer = {
  sandbox_id: string;
  state: "creating" | "starting" | "running" | "stopping" | "stopped" | "error" | "destroyed";
  generation: number;
  desktop: boolean;
  idle_seconds: number;
};

export type EchoLease = {
  lease_id: string;
  holder: string;
  kind: "agent" | "human";
  expires_at: number;
};

export type EchoOperationResult = {
  request_id: string;
  status: "succeeded" | "failed" | "running" | "unknown";
  result?: Record<string, unknown>;
  error?: { status?: number; message?: string };
};

const requestStage = (path: string) => {
  if (path === "/echo/computers") return "allocation";
  if (path.includes("/lease")) return "lease";
  if (path.endsWith("/operations")) return "operation";
  if (path.endsWith("/start")) return "start";
  if (path.endsWith("/bindings")) return "binding";
  return "status";
};

export class SandboxRequestError extends Error {
  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(detail);
  }
}

export class SandboxEchoClient {
  constructor(private readonly connection: ResolvedSandboxConnection) {}

  get baseUrl() {
    return this.connection.baseUrl;
  }

  get token() {
    return this.connection.token;
  }

  private headers(json = true): Record<string, string> {
    const out: Record<string, string> = {};
    if (this.connection.token) out.Authorization = `Bearer ${this.connection.token}`;
    if (json) out["Content-Type"] = "application/json";
    return out;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    retry = true,
  ): Promise<T> {
    const headers = this.headers(body !== undefined);
    if (method === "POST" && (path === "/echo/computers" || path.endsWith("/operations"))) {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (zone) headers["X-Loop-Time-Zone"] = zone;
    }
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${this.connection.baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
      });
      text = await response.text();
    } catch (error) {
      signal?.throwIfAborted();
      const cause = error instanceof Error ? error.cause : undefined;
      const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
      const reason =
        typeof code === "string" && /^(?:E[A-Z0-9_]+|UND_ERR_[A-Z_]+|CERT_[A-Z_]+)$/.test(code)
          ? code
          : "connection failed";
      if (
        retry &&
        (method === "GET" || path === "/echo/computers") &&
        ["ECONNRESET", "EPIPE", "EAI_AGAIN", "UND_ERR_SOCKET", "ECONNREFUSED"].includes(reason)
      ) {
        await delay(200, undefined, { signal });
        return this.request<T>(method, path, body, signal, false);
      }
      throw new TypeError(
        "Loop Sandbox " + requestStage(path) + " request failed (" + reason + ")",
        {
          cause: error,
        },
      );
    }
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }
    if (!response.ok) {
      const detail =
        parsed && typeof parsed === "object" && "detail" in parsed
          ? String((parsed as { detail: unknown }).detail)
          : `Loop Sandbox request failed (${response.status})`;
      throw new SandboxRequestError(response.status, detail);
    }
    return parsed as T;
  }

  async ensureDesktopComputer(scopeKey: string, signal?: AbortSignal): Promise<EchoComputer> {
    const reqId = "loop-" + createHash("sha256").update(scopeKey).digest("hex").slice(0, 24);
    // Only the idempotent scope request identifies the correct browser profile.
    let computer = await this.request<EchoComputer>(
      "POST",
      "/echo/computers",
      { request_id: reqId, desktop: true, idle_seconds: 1800 },
      signal,
    );
    if (computer.state !== "running") {
      computer = await this.request<EchoComputer>(
        "POST",
        `/echo/computers/${computer.sandbox_id}/start`,
        undefined,
        signal,
      );
    }
    return computer;
  }

  async getComputer(sandboxId: string, signal?: AbortSignal): Promise<EchoComputer> {
    return this.request<EchoComputer>("GET", `/echo/computers/${sandboxId}`, undefined, signal);
  }

  async startComputer(sandboxId: string, signal?: AbortSignal): Promise<EchoComputer> {
    return this.request<EchoComputer>(
      "POST",
      `/echo/computers/${sandboxId}/start`,
      undefined,
      signal,
    );
  }

  async bindConversation(sandboxId: string, conversationId: string, signal?: AbortSignal) {
    await this.request(
      "PUT",
      `/echo/computers/${sandboxId}/bindings`,
      { conversation_id: conversationId },
      signal,
    );
  }

  async acquireLease(
    sandboxId: string,
    holder: string,
    kind: "agent" | "human",
    seconds = 180,
    signal?: AbortSignal,
  ): Promise<EchoLease> {
    return this.request<EchoLease>(
      "POST",
      `/echo/computers/${sandboxId}/lease`,
      { holder, kind, seconds },
      signal,
    );
  }

  async releaseLease(sandboxId: string, leaseId: string, signal?: AbortSignal) {
    await this.request(
      "DELETE",
      `/echo/computers/${sandboxId}/lease/${leaseId}`,
      undefined,
      signal,
    );
  }

  async operation(
    name: "browser" | "desktop",
    sandboxId: string,
    generation: number,
    conversationId: string,
    executionId: string,
    leaseId: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const outcome = await this.request<EchoOperationResult>(
      "POST",
      `/echo/computers/${sandboxId}/operations`,
      {
        request_id: "op-" + randomUUID().replace(/-/g, ""),
        generation,
        actor: {
          conversation_id: conversationId,
          agent_id: "loop",
          execution_id: executionId,
        },
        lease_id: leaseId,
        name,
        arguments: args,
      },
      signal,
    );
    if (outcome.status !== "succeeded") {
      throw new Error(outcome.error?.message ?? "Sandbox browser operation failed");
    }
    return outcome.result ?? {};
  }

  async proxyAsset(
    sandboxId: string,
    assetPath: string,
  ): Promise<{ status: number; contentType: string; body: Uint8Array }> {
    const clean = assetPath.replace(/^\/+/, "");
    const response = await fetch(
      `${this.connection.baseUrl}/echo/computers/${sandboxId}/desktop/${clean}`,
      { headers: this.headers(false) },
    );
    const body = new Uint8Array(await response.arrayBuffer());
    return {
      status: response.status,
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
      body,
    };
  }

  streamUrl(sandboxId: string): string {
    const parsed = new URL(this.connection.baseUrl);
    const proto = parsed.protocol === "https:" ? "wss:" : "ws:";
    const prefix = parsed.pathname.replace(/\/+$/, "");
    return `${proto}//${parsed.host}${prefix}/echo/computers/${sandboxId}/desktop-stream`;
  }
}

import { createHash, randomUUID } from "node:crypto";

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
  ): Promise<T> {
    const headers = this.headers(body !== undefined);
    if (method === "POST" && (path === "/echo/computers" || path.endsWith("/operations"))) {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (zone) headers["X-Loop-Time-Zone"] = zone;
    }
    const response = await fetch(`${this.connection.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
    const text = await response.text();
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
      throw new Error(detail);
    }
    return parsed as T;
  }

  async ensureDesktopComputer(scopeKey: string, signal?: AbortSignal): Promise<EchoComputer> {
    const reqId = "loop-" + createHash("sha256").update(scopeKey).digest("hex").slice(0, 24);
    let computer: EchoComputer;
    try {
      computer = await this.request<EchoComputer>(
        "POST",
        "/echo/computers",
        { request_id: reqId, desktop: true, idle_seconds: 1800 },
        signal,
      );
    } catch (error) {
      // Reuse an existing desktop computer if capacity (4) is already reached.
      const list = await this.request<EchoComputer[]>("GET", "/echo/computers", undefined, signal);
      const existing =
        list.find((item) => item.desktop && item.state === "running") ??
        list.find((item) => item.desktop && item.state !== "destroyed");
      if (!existing) throw error;
      computer = existing;
    }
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

import { createHash } from "node:crypto";
import type { AgentTool } from "@loop/agent";

import { McpToolResultError } from "./connection-errors";
import { McpAttempts } from "./mcp-attempts";

type Content = Awaited<ReturnType<AgentTool["execute"]>>;
type Check = (signal: AbortSignal) => Promise<Content>;
type Classify = (content: Content) => "confirmed" | "not_applied" | "inconclusive";

/** Only the host can attest to a read or associate a change with an authoritative check. */
export type McpRecoveryResolver = (call: {
  serverId: string;
  toolName: string;
  args: Record<string, unknown>;
}) =>
  | { readOnly: true }
  | { operationId: string; toolName: string; args: Record<string, unknown>; classify: Classify }
  | undefined;

export type McpRecoveryProgress = {
  id: number;
  phase: "unknown" | "checking" | "inconclusive" | "confirmed" | "not_applied" | "paused";
  attempt: number;
  maxChecks: number;
};

type Operation = McpRecoveryProgress & {
  tool: string;
  key: string;
  deadline: number;
  last?: string;
  same: number;
  reason?: string;
};

const receipt = (op: Operation) => {
  const label = op.tool + " (#" + op.id + ")";
  if (op.phase === "confirmed")
    return "MCP operation confirmed for " + label + ". Do not repeat it.";
  if (op.phase === "not_applied")
    return "MCP operation verified as not applied for " + label + ". No replay performed.";
  const unknown = "Unknown MCP outcome for " + label + ". ";
  if (op.phase === "paused")
    return unknown + "Operation paused (" + op.reason + "). Report uncertainty and do not retry.";
  return (
    unknown +
    "Check the external state with an appropriate read-only tool via await verifyMcp(" +
    op.id +
    ", name, args). Checks used: " +
    op.attempt +
    "/" +
    op.maxChecks +
    ". Stop checking if the evidence is conclusive. Do not repeat the change."
  );
};

/** One user input, shared by all its scripts. No raw arguments or results retained. */
export class McpRecovery {
  private readonly operations = new Map<number, Operation>();
  private readonly blocked = new Map<string, Operation>();
  private readonly updates = new Set<Operation>();
  private readonly checks = new McpAttempts();

  constructor(private readonly notify?: (progress: McpRecoveryProgress) => void) {}

  guard(key: string): void {
    const op = this.blocked.get(key);
    if (!op) return;
    this.updates.add(op);
    throw new Error("Duplicate MCP operation stopped. " + receipt(op));
  }

  unknown(tool: string, key: string): number {
    const id = this.operations.size + 1;
    const op: Operation = {
      tool,
      key,
      id,
      phase: "unknown",
      attempt: 0,
      maxChecks: 4,
      deadline: performance.now() + 60_000,
      same: 0,
    };
    this.operations.set(id, op);
    this.blocked.set(key, op);
    this.update(op, "unknown");
    return id;
  }

  source(id: number): string | undefined {
    return this.operations.get(id)?.tool;
  }

  resolved(id: number): boolean {
    const phase = this.operations.get(id)?.phase;
    return phase === "not_applied" || phase === "confirmed";
  }

  receipts(): string[] {
    const messages = Array.from(this.updates, receipt);
    this.updates.clear();
    return messages;
  }

  private update(op: Operation, phase: Operation["phase"], reason?: string) {
    op.phase = phase;
    op.reason = reason;
    this.updates.add(op);
    const { id, attempt, maxChecks } = op;
    this.notify?.({ id, phase, attempt, maxChecks });
  }

  async automatic(
    id: number,
    signal: AbortSignal,
    check: Check,
    classify: Classify,
  ): Promise<string> {
    const op = this.operations.get(id)!;
    do {
      try {
        await this.verify(id, signal, check, classify);
      } catch {
        signal.throwIfAborted();
        if (op.phase !== "inconclusive") break;
      }
    } while (op.phase === "inconclusive");
    return receipt(op);
  }

  async verify(
    id: number,
    signal: AbortSignal,
    check: Check,
    classify?: Classify,
  ): Promise<Content> {
    const op = this.operations.get(id);
    if (!op || (op.phase !== "unknown" && op.phase !== "inconclusive"))
      throw new Error("MCP verification unavailable, paused or complete");
    signal.throwIfAborted();
    const remaining = op.deadline - performance.now();
    if (remaining <= 0) {
      this.update(op, "paused", "deadline");
      throw new Error(receipt(op));
    }
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), Math.ceil(remaining));
    const combined = AbortSignal.any([signal, deadline.signal]);
    const key = String(id);
    op.attempt++;
    this.update(op, "checking");
    try {
      await this.checks.before(key, combined);
      combined.throwIfAborted();
      const content = await check(combined);
      combined.throwIfAborted();
      const verdict = classify?.(content) ?? "inconclusive";
      if (verdict === "confirmed" || verdict === "not_applied") {
        if (verdict === "not_applied") this.blocked.delete(op.key);
        this.update(op, verdict);
        return content;
      }
      const digest = createHash("sha256").update(JSON.stringify(content)).digest("hex");
      op.same = op.last === digest ? op.same + 1 : 1;
      op.last = digest;
      this.inconclusive(op);
      return content;
    } catch (error) {
      if (combined.aborted) this.update(op, "paused", signal.aborted ? "cancelled" : "deadline");
      else if (error instanceof McpToolResultError && error.retryable) {
        op.same = 0;
        this.inconclusive(op);
      } else this.update(op, "paused", "verification unavailable or denied");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private inconclusive(op: Operation) {
    if (op.same >= 3) this.update(op, "paused", "no progress");
    else if (op.attempt >= op.maxChecks) this.update(op, "paused", "check limit");
    else {
      this.checks.failed(String(op.id));
      this.update(op, "inconclusive");
    }
  }
}

import { createHash } from "node:crypto";
import type { SessionEvent, SessionSnapshot } from "../shared/protocol";
import { NothingToCompactError } from "@loop/coding-agent";
import { applyEvent } from "../shared/session-projection";
import { projectTools } from "../shared/tool-projection";
import { HttpError, errorText } from "./http/errors";
import type { SessionPort } from "./loop";
import { SessionEvents } from "./session-events";
import { SessionApprovals } from "./session-approvals";
import { sessionModel, settledSnapshot } from "./session-model";
import { type PromptImage, promptContent } from "../shared/prompt-images";
import type { PromptFile } from "../shared/prompt-files";
import type { PromptForm } from "../shared/prompt-form";
import type { KnowledgeSource } from "../shared/knowledge";
import type { ArtifactAttachment } from "../shared/artifacts";

export class SessionController {
  readonly createdAt = new Date().toISOString();
  readonly events: SessionEvents;
  readonly approvals: SessionApprovals;
  snapshot: SessionSnapshot;
  private unsubscribe: () => void;
  private active: Promise<void> = Promise.resolve();
  private requests = new Map<string, { text: string; runId: string }>();
  private settled = false;

  constructor(
    readonly session: SessionPort,
    readonly workspaceId: string | null,
  ) {
    this.snapshot = {
      streamId: "",
      sessionId: session.sessionId,
      workspaceId,
      state: session.state,
      model: sessionModel(this.session),
      effort: session.effort,
      operation: "idle",
      tools: projectTools(session.state.messages),
    };
    this.events = new SessionEvents(session.sessionId, () => this.snapshot);
    this.snapshot.streamId = this.events.streamId;
    this.approvals = new SessionApprovals(session, this.events);
    this.unsubscribe = session.subscribe((event) => this.onEvent(event));
  }

  get busy(): boolean {
    const { hasPendingSave, pendingApprovals } = this.session.state;
    return this.snapshot.operation !== "idle" || hasPendingSave || !!pendingApprovals?.length;
  }
  prompt(
    requestId: string,
    text: string,
    images: PromptImage[] = [],
    files: PromptFile[] = [],
    skills: string[] = [],
    steering = false,
    form?: PromptForm,
    artifacts?: ArtifactAttachment[],
    sources?: KnowledgeSource[],
  ): string {
    const content = promptContent(text, images, files, form, artifacts, sources);
    const signature = createHash("sha256")
      .update(JSON.stringify({ content, skills, steering }))
      .digest("hex");
    const existing = this.requests.get(requestId);
    if (existing?.text !== undefined && existing.text !== signature)
      throw new HttpError(409, "request_conflict");
    if (existing) return existing.runId;
    if (this.snapshot.operation !== "idle" && this.snapshot.operation !== "prompt")
      throw new HttpError(409, "session_busy");
    if (this.session.state.hasPendingSave) throw new HttpError(409, "pending_save");
    if (images.length && !this.session.model.input.includes("image"))
      throw new HttpError(400, "model_images_unsupported");
    const runId = crypto.randomUUID();
    this.requests.set(requestId, { text: signature, runId });
    if (this.requests.size > 256) this.requests.delete(this.requests.keys().next().value!);
    this.snapshot.acceptedRequestIds = [...this.requests.keys()];
    if (
      steering ||
      this.snapshot.operation === "prompt" ||
      this.session.state.canResume ||
      this.session.state.queue?.length
    ) {
      try {
        if (!this.session.enqueue) throw new HttpError(409, "session_busy");
        this.session.enqueue(content, { skills, id: requestId, steering });
      } catch (error) {
        this.requests.delete(requestId);
        this.snapshot.acceptedRequestIds = [...this.requests.keys()];
        throw error;
      }
      return runId;
    }
    this.settled = false;
    this.snapshot = {
      ...this.snapshot,
      operation: "prompt",
      requestId,
      runId,
      commandError: undefined,
      state: { ...this.snapshot.state, isRunning: true, outcome: "idle", error: undefined },
    };
    this.events.publish({ type: "run.accepted", requestId, runId });
    this.active = this.session
      .prompt(content, skills.length ? { skills } : {})
      .catch((error) => {
        if (this.snapshot.runId === runId && !this.settled)
          this.snapshot.commandError = errorText(error);
      })
      .finally(() => {
        if (this.snapshot.runId === runId && !this.settled) this.sync();
      });
    return runId;
  }

  async prepareSkills(requestId: string, skills: string[], signal: AbortSignal): Promise<void> {
    if (!skills.length || this.requests.has(requestId)) return;
    if (!this.session.validateSkillSelection) throw new HttpError(400, "skills_unavailable");
    try {
      await this.session.validateSkillSelection(skills, signal);
    } catch (error) {
      throw new HttpError(400, "skill_selection_unavailable", errorText(error));
    }
    signal.throwIfAborted();
  }

  waitForCompletion(): Promise<void> {
    return this.active;
  }

  async abort(reason?: Error | string): Promise<void> {
    await this.session.abort(reason);
    await this.active;
  }

  async updateReadState(receipt: number | "unread"): Promise<boolean> {
    if (receipt !== "unread" && this.session.state.hasPendingSave)
      throw new HttpError(409, "pending_save");
    const manager = this.session.sessionManager;
    const accepted =
      receipt === "unread" ? await manager.markUnread() : await manager.markRead(receipt);
    if (!accepted) return false;
    this.snapshot = {
      ...this.snapshot,
      state: { ...this.snapshot.state, unread: manager.unread },
    };
    this.events.publish({ type: "session.state", snapshot: this.snapshot });
    return true;
  }

  async command(
    operation: Exclude<SessionSnapshot["operation"], "idle" | "prompt">,
    action: () => Promise<void>,
  ): Promise<void> {
    this.assertIdle(operation === "flush");
    this.snapshot = { ...this.snapshot, operation, commandError: undefined };
    if (operation === "compact") this.snapshot.compactionStartedAt = Date.now();
    this.events.publish({ type: "session.state", snapshot: this.snapshot });
    const work = Promise.resolve()
      .then(action)
      .catch((error) => {
        if (!(error instanceof NothingToCompactError))
          this.snapshot.commandError = errorText(error);
        throw error;
      })
      .finally(() => this.sync());
    this.active = work.catch(() => {});
    await work;
  }

  async close(): Promise<void> {
    await this.abort();
    if (this.session.state.hasPendingSave) await this.command("flush", () => this.session.flush());
    this.dispose();
    await this.session.flushTrace?.();
  }

  dispose(): void {
    this.assertIdle();
    this.session.dispose();
    this.approvals.dispose();
    this.unsubscribe();
    this.events.close();
  }

  private assertIdle(allowPending = false): void {
    if (this.snapshot.operation !== "idle" || this.session.state.pendingApprovals?.length)
      throw new HttpError(409, "session_busy");
    if (!allowPending && this.session.state.hasPendingSave)
      throw new HttpError(409, "pending_save");
  }

  private sync(): void {
    this.snapshot = settledSnapshot(this.session, this.snapshot);
    this.events.publish({ type: "session.state", snapshot: this.snapshot });
  }
  private onEvent(event: SessionEvent): void {
    if (event.type === "queue_changed") {
      const state = this.session.state;
      this.snapshot = { ...this.snapshot, state, operation: state.isRunning ? "prompt" : "idle" };
      this.events.publish({ type: "session.state", snapshot: this.snapshot });
      return;
    }
    if (
      event.type === "planning_changed" ||
      event.type === "session_title" ||
      event.type === "permission_changed" ||
      event.type.startsWith("user_input_") ||
      event.type === "approval_requested" ||
      event.type === "approval_resolved"
    ) {
      this.snapshot = applyEvent(this.snapshot, event);
      this.events.publish({ type: "session.state", snapshot: this.snapshot });
      return;
    }
    const messageIndex =
      "message" in event
        ? (this.snapshot.draftIndex ?? this.snapshot.state.messages.length)
        : undefined;
    this.snapshot = applyEvent(this.snapshot, event, messageIndex);
    this.events.publish({ type: "loop.event", runId: this.snapshot.runId!, event, messageIndex });
    if (event.type === "agent_settled") {
      this.settled = true;
      this.sync();
    }
  }
}

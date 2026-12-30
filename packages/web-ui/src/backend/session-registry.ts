import { SessionManager } from "@loop/coding-agent";
import type { Project, SessionSummary, PermissionPreset } from "../shared/protocol";
import { HttpError } from "./http/errors";
import type { LoopBridge } from "./loop";
import type { ProjectStore } from "./projects/project-store";
import { SessionController } from "./session-controller";
import * as lifecycle from "./session-lifecycle";
import { updateArchive } from "./session-archive";
import { projectSidebar, sessionSummaries } from "./session-summaries";
import { ListEvents } from "./list-events";

export class SessionRegistry {
  readonly events = new ListEvents();
  private instances = new Map<string, SessionController>();
  private loading = new Map<string, Promise<SessionController>>();
  private owners = new Map<string, string | null>();
  private pending = new Map<string | null, number>();
  private removing = new Set<string | null>();
  private removed = new Set<string | null>();
  private closing = false;
  private configuring = false;
  private operations = new Set<Promise<unknown>>();

  activeSessions(): Iterable<SessionController> {
    return this.instances.values();
  }

  constructor(
    readonly projects: ProjectStore,
    readonly loop: LoopBridge,
  ) {}

  sidebar = (unread: boolean, live?: SessionSummary | null) =>
    projectSidebar(this, this.owners, unread, live);

  async list(workspaceId: string | null): Promise<SessionSummary[]> {
    const records = await this.loop.list(await this.project(workspaceId));
    for (const record of records) this.owners.set(record.id, workspaceId);
    return sessionSummaries(records, this.instances.values(), workspaceId);
  }

  updateReadState(
    workspaceId: string | null,
    id: string,
    receipt: number | "unread",
  ): Promise<boolean> {
    return this.withProject(workspaceId, async () => {
      const controller = await this.get(id);
      if (controller.workspaceId !== workspaceId) throw new HttpError(404, "session_not_found");
      return controller.updateReadState(receipt);
    });
  }

  async create(
    workspaceId: string | null,
    permission?: PermissionPreset,
  ): Promise<SessionController> {
    return this.withProject(workspaceId, async (project) => {
      const session = await this.loop.load(project, undefined, permission);
      const controller = new SessionController(session, workspaceId);
      this.events.watch(controller);
      this.instances.set(session.sessionId, controller);
      this.owners.set(session.sessionId, workspaceId);
      return controller;
    });
  }

  setPinned(workspaceId: string | null, id: string, pinned: boolean): Promise<string | undefined> {
    return this.withProject(workspaceId, async () => {
      if (typeof pinned !== "boolean") throw new HttpError(400, "invalid_pinned_state");
      const controller = await this.get(id);
      if (controller.workspaceId !== workspaceId) throw new HttpError(404, "session_not_found");
      const pinnedAt = await controller.session.sessionManager.setPinned(pinned);
      this.events.publish({ type: "sessions.changed", workspaceId });
      return pinnedAt;
    });
  }

  async get(id: string): Promise<SessionController> {
    if (this.closing) throw new HttpError(503, "server_closing");
    let owner = this.owners.get(id);
    if (owner === undefined) {
      if (this.loop.standaloneProject) await this.list(null);
      owner = this.owners.get(id);
      for (const project of await this.projects.list()) {
        if (owner !== undefined) break;
        if (project.accessible) await this.list(project.id);
        owner = this.owners.get(id);
        if (owner !== undefined) break;
      }
    }
    if (owner === undefined) throw new HttpError(404, "session_not_found");
    this.assertAvailable(owner);
    await this.project(owner);
    this.assertAvailable(owner);
    const existing = this.instances.get(id) ?? this.loading.get(id);
    if (existing) return existing;
    const workspaceId = owner;
    const promise = this.withProject(workspaceId, async (project) => {
      const session = await this.loop.load(project, id);
      const controller = new SessionController(session, workspaceId);
      this.events.watch(controller);
      this.instances.set(id, controller);
      return controller;
    }).finally(() => this.loading.delete(id));
    this.loading.set(id, promise);
    return promise;
  }

  async invalidateSavedHistory(id: string, file: string, signal: AbortSignal): Promise<void> {
    const item = this.instances.get(id) ?? (await this.loading.get(id));
    if (!item || item.busy || item.session.sessionManager.getSessionFile() !== file) return;
    const saved = await SessionManager.open(file, false);
    if (signal.aborted || this.closing || this.instances.get(id) !== item || item.busy) return;
    if (saved.messages.length <= item.snapshot.state.messages.length) return;
    this.instances.delete(id);
    item.dispose();
  }
  assertAvailable(workspaceId: string | null): void {
    if (this.closing) throw new HttpError(503, "server_closing");
    if (this.configuring) throw new HttpError(409, "provider_busy");

    if (this.removed.has(workspaceId)) throw new HttpError(404, "project_not_found");

    if (this.removing.has(workspaceId)) throw new HttpError(409, "project_busy");
  }

  remove(workspaceId: string | null): Promise<void> {
    if (workspaceId === null) throw new HttpError(400, "invalid_workspaceId");
    return this.changeProject(workspaceId, () => this.projects.remove(workspaceId), "remove");
  }

  archive(
    workspaceId: string | null,
    ids: string[],
    archived: boolean | "delete" | "delete-session",
  ): Promise<void> {
    const { loop, instances, owners } = this;
    const state = { loop, instances, owners };
    return this.changeProject(
      workspaceId,
      async () => updateArchive(await this.project(workspaceId), ids, archived, state),
      typeof archived === "boolean" ? new Set(ids) : "delete",
    );
  }

  private async changeProject(
    workspaceId: string | null,
    action: () => Promise<void>,
    scope: "remove" | "delete" | ReadonlySet<string>,
  ): Promise<void> {
    this.assertAvailable(workspaceId);
    const remove = scope === "remove";
    this.removing.add(workspaceId);

    try {
      const sessions = [...this.instances.values()].filter(
        (item) =>
          item.workspaceId === workspaceId &&
          (typeof scope === "string" || scope.has(item.session.sessionId)),
      );

      lifecycle.assertProjectIdle(this.pending.get(workspaceId), sessions);

      const work = action();
      this.operations.add(work);
      try {
        await work;
      } finally {
        this.operations.delete(work);
        this.events.publish({
          type: remove ? "projects.changed" : "sessions.changed",
          workspaceId,
        });
      }
      if (!remove) return;
      this.removed.add(workspaceId);
      await lifecycle.disposeSessions(sessions);
      lifecycle.forgetProject(workspaceId, this.instances, this.owners);
    } finally {
      this.removing.delete(workspaceId);
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    try {
      await Promise.allSettled(this.operations);
      await lifecycle.closeSessions(this.instances.values());
    } finally {
      this.events.close();
    }
  }

  async configure(action: () => Promise<void>): Promise<void> {
    this.assertAvailable("");

    if (
      this.operations.size ||
      this.removing.size ||
      [...this.instances.values()].some((item) => item.busy)
    )
      throw new HttpError(409, "provider_busy");

    this.configuring = true;
    const work = Promise.resolve().then(async () => {
      await lifecycle.cancelTitles(this.instances.values());
      await action();
    });

    this.operations.add(work);
    try {
      await work;
    } finally {
      this.configuring = false;
      this.operations.delete(work);
    }
  }
  async project(id: string | null): Promise<Project> {
    if (id !== null) return this.projects.get(id);
    if (!this.loop.standaloneProject) throw new HttpError(400, "standalone_unavailable");
    return this.loop.standaloneProject();
  }

  withProject<T>(id: string | null, operation: (project: Project) => Promise<T>): Promise<T> {
    this.assertAvailable(id);
    this.pending.set(id, (this.pending.get(id) ?? 0) + 1);

    const work = this.project(id)
      .then(operation)
      .finally(() => {
        this.pending.set(id, this.pending.get(id)! - 1);
        this.operations.delete(work);
      });

    this.operations.add(work);
    return work;
  }
}

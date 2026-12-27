import type { SessionPlanning } from "./planning-types";
import { validatePlanning } from "./planning-types";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { realpathSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import type { Message } from "@earendil-works/pi-ai";

import { getAgentDir, getSessionDir } from "../config";
import {
  readSessionFiles,
  publishConflictCopy,
  SessionVersionConflictError,
  writeSessionFiles,
  migrateSessionFiles,
  readHistoryPage,
} from "./storage/session-files";
import { validateMessages } from "./messages";
import { isModelEffort } from "./models/model-effort";
import { fallbackTitle, titleInputs, validTitle } from "./titles/title-text";
import type { SessionTitle } from "./titles/types";
import type { ModelSelection, SessionData, SessionHeader, SessionInfo } from "./types/storage";
import {
  resolveArtifact,
  stageArtifactRemoval,
  stageArtifacts,
  validateArtifacts,
} from "./artifacts/session-artifacts";
import {
  discardUploadedAttachments,
  findArtifactAttachment,
  saveArtifactAttachment,
  saveUploadedAttachment,
} from "./artifacts/attachment-files";
import type { SessionArtifact } from "./artifacts/session-artifacts";
import { validateBookmarks } from "./session-bookmarks";
import { DEFAULT_PERMISSION_PRESET, isPermissionPreset } from "./permissions/types";
import type { PermissionPreset } from "./permissions/types";
import { validateRuntimeContexts } from "./runtime-context";
import type { RuntimeContextSnapshot } from "./runtime-context";
import { validateCompactions } from "./context/compaction-checkpoint";
import type { CompactionCheckpoint } from "./context/compaction-checkpoint";
import { validateSystemPromptState } from "./context/system-prompt-state";
import type { SystemPromptCheckpoint } from "./context/system-prompt-state";

import { validatePromptTimings } from "./prompt-timing";
import type { PromptTiming } from "./prompt-timing";

export type SessionWriteEvent = {
  type: "session.save.started" | "session.save.completed";
  operationId: string;
  messageCount: number;
  persisted: boolean;
  outcome?: "success" | "error";
  error?: string;
};

class UnsupportedSessionFormatError extends Error {
  constructor() {
    super("Unsupported session format or version");
  }
}

export class SessionManager {
  private pending?: SessionData;
  private conflict = false;
  private writing = false;
  private writes: Promise<void> = Promise.resolve();
  private writeListeners = new Set<(event: SessionWriteEvent) => void>();

  subscribeWrites(listener: (event: SessionWriteEvent) => void): () => void {
    this.writeListeners.add(listener);
    return () => {
      this.writeListeners.delete(listener);
    };
  }

  private notifyWrite(event: SessionWriteEvent): void {
    for (const listener of this.writeListeners) {
      try {
        listener({ ...event });
      } catch {
        /* Observers never alter persistence. */
      }
    }
  }

  private constructor(
    private data: SessionData,
    readonly sessionFile?: string,
    private draft = false,
    readonly restored = false,
    private readonly storage: { version?: string } = {},
  ) {}

  static inMemory(cwd = process.cwd()): SessionManager {
    const now = new Date().toISOString();

    return new SessionManager({
      header: {
        format: "loop-session",
        version: 2,
        permissionPreset: DEFAULT_PERMISSION_PRESET,
        id: crypto.randomUUID(),
        cwd: realpathSync(cwd),
        createdAt: now,
        updatedAt: now,
        unread: false,
      },
      messages: [],
    });
  }

  static async create(cwd: string, sessionDir = getSessionDir(cwd)): Promise<SessionManager> {
    if (!(await stat(cwd)).isDirectory()) throw new Error("Session cwd is not a directory");

    const memory = SessionManager.inMemory(cwd);
    const manager = new SessionManager(
      memory.data,
      join(resolve(sessionDir), memory.data.header.id, "meta.json"),
    );

    await manager.write(manager.data);

    return manager;
  }

  static draft(cwd: string, sessionDir = getSessionDir(cwd)): SessionManager {
    const memory = SessionManager.inMemory(cwd);
    return new SessionManager(
      memory.data,
      join(resolve(sessionDir), memory.data.header.id, "meta.json"),
      true,
    );
  }

  static async open(path: string, migrate = true): Promise<SessionManager> {
    const split = basename(path) === "meta.json";
    if (!split && migrate) {
      const next = join(path.slice(0, -6), "meta.json");
      let exists = false;
      try {
        await stat(next);
        exists = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      if (exists) return SessionManager.open(next);
    }
    const data = split ? await readSessionFiles(path) : undefined;
    const lines = data
      ? [JSON.stringify(data.header), ...data.messages.map((message) => JSON.stringify(message))]
      : (await readFile(path, "utf8")).trim().split("\n");
    const storedHeader = JSON.parse(lines.shift() ?? "") as SessionHeader & {
      runTimings?: unknown;
    };

    if (storedHeader?.format !== "loop-session" || storedHeader.version !== 2)
      throw new UnsupportedSessionFormatError();

    // Discard obsolete section metadata without rewriting files on read.
    const { runTimings: _obsoleteTimings, ...header } = storedHeader;

    if (
      typeof header.id !== "string" ||
      !/^[a-f0-9-]{36}$/.test(header.id) ||
      typeof header.cwd !== "string" ||
      !isAbsolute(header.cwd) ||
      typeof header.createdAt !== "string" ||
      typeof header.updatedAt !== "string" ||
      !Number.isFinite(Date.parse(header.createdAt)) ||
      !Number.isFinite(Date.parse(header.updatedAt)) ||
      (header.unread !== undefined && typeof header.unread !== "boolean") ||
      (header.pinnedAt !== undefined &&
        (typeof header.pinnedAt !== "string" ||
          !Number.isFinite(Date.parse(header.pinnedAt)) ||
          new Date(header.pinnedAt).toISOString() !== header.pinnedAt)) ||
      !isPermissionPreset(header.permissionPreset) ||
      (header.title !== undefined && !validTitle(header.title)) ||
      (header.model !== undefined &&
        (!header.model ||
          typeof header.model.provider !== "string" ||
          typeof header.model.id !== "string" ||
          (header.model.effort !== undefined && !isModelEffort(header.model.effort))))
    )
      throw new Error("Invalid session metadata");

    if (header.planning !== undefined) validatePlanning(header.planning);
    validateArtifacts(header.artifacts);

    if (!(await stat(header.cwd)).isDirectory()) throw new Error("Session cwd is not a directory");

    const messages: unknown = lines.map((line) => JSON.parse(line));

    validateMessages(messages);
    validateBookmarks(header.bookmarks, messages);
    validateRuntimeContexts(header.runtimeContexts, messages);
    validatePromptTimings(header.promptTimings, messages);
    validateCompactions(header.compactions, messages);
    validateSystemPromptState(header.systemPromptCheckpoints, messages);

    if (!split && migrate)
      return SessionManager.open(await migrateSessionFiles(path, { header, messages }));
    return new SessionManager({ header, messages }, resolve(path), false, true, {
      version: data?.storageVersion,
    });
  }

  static async list(
    cwd: string | undefined,
    sessionDir = cwd ? getSessionDir(cwd) : undefined,
  ): Promise<SessionInfo[]> {
    if (!sessionDir) throw new Error("Session directory is required without cwd");
    let names: string[];

    try {
      names = await readdir(sessionDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];

      throw error;
    }

    const sessions: SessionInfo[] = [];

    const paths = names
      .filter((name) => name.endsWith(".jsonl") && !names.includes(name.slice(0, -6)))
      .map((name) => join(sessionDir, name));
    for (const name of names.filter((name) => /^[a-f0-9-]{36}$/.test(name)))
      paths.push(join(sessionDir, name, "meta.json"));
    for (const path of paths) {
      let manager: SessionManager;
      try {
        manager = await SessionManager.open(path, false);
      } catch (error) {
        if (
          ((error as NodeJS.ErrnoException).code === "ENOENT" &&
            (error as NodeJS.ErrnoException).path === path) ||
          error instanceof UnsupportedSessionFormatError ||
          (error instanceof Error && error.message === "Unsupported session format or version")
        )
          continue;
        throw error;
      }
      const header = manager.getHeader();

      if (cwd === undefined || realpathSync(header.cwd) === realpathSync(cwd))
        sessions.push({
          ...header,
          path: manager.sessionFile!,
          messageCount: manager.messages.length,
          userMessageCount: manager.messages.filter((message) => message.role === "user").length,
        });
    }

    return sessions.sort(
      (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
    );
  }

  static async continueRecent(
    cwd: string,
    sessionDir = getSessionDir(cwd),
  ): Promise<SessionManager> {
    const recent = (await SessionManager.list(cwd, sessionDir))[0];

    return recent ? SessionManager.open(recent.path) : SessionManager.create(cwd, sessionDir);
  }

  get messages(): Message[] {
    return structuredClone((this.pending ?? this.data).messages);
  }

  async readHistory(before?: number, revision?: string) {
    await this.waitForWrites();
    if (!this.sessionFile || this.pending || this.draft) {
      const messages = this.messages;
      const end = before ?? messages.length;
      if (!Number.isSafeInteger(end) || end < 0 || end > messages.length)
        throw new Error("Invalid history cursor");
      const starts = messages.flatMap((message, index) =>
        message.role === "user" && index < end ? [index] : [],
      );
      const start = starts.length <= 3 ? 0 : starts.at(-3)!;
      return {
        messages: messages.slice(start, end),
        start,
        end,
        total: messages.length,
        revision: "memory",
      };
    }
    return this.serialize(() => readHistoryPage(this.sessionFile!, before, revision));
  }

  get hasPendingSave(): boolean {
    return this.pending !== undefined;
  }

  get hasSaveConflict(): boolean {
    return this.conflict;
  }

  saveConflictCopy(): Promise<string> {
    return this.serialize(async () => {
      const directory = this.getSessionDir();
      if (!this.pending || !this.conflict || !directory)
        throw new Error("No pending save conflict");
      const id = crypto.randomUUID();
      // Registered artifact files belong to the original session directory.
      const header = { ...this.pending.header, id, artifacts: undefined };
      const path = await publishConflictCopy(directory, {
        header,
        messages: this.pending.messages,
      });
      this.pending = undefined;
      this.conflict = false;
      return path;
    });
  }

  get unread(): boolean {
    return (this.pending ?? this.data).header.unread ?? false;
  }

  /** Clear only the completed output the reader actually saw, inside the history write queue. */
  markRead(messageCount: number): Promise<boolean> {
    if (!Number.isSafeInteger(messageCount) || messageCount < 0)
      return Promise.reject(new Error("Invalid read message count"));
    return this.serialize(async () => {
      if (this.hasPendingSave) throw new Error("Pending session save; call flush first");
      if (!messageCount || this.data.messages.length !== messageCount) return false;
      if (!this.data.header.unread) return true;
      const next = { ...this.data, header: { ...this.data.header, unread: false } };
      await this.write(next);
      this.data = next;
      // A commit may have been prepared while this write awaited disk. Preserve newer output.
      if (
        this.pending &&
        !this.pending.messages.slice(messageCount).some((message) => message.role !== "user")
      )
        this.pending.header.unread = false;
      return true;
    });
  }

  /** Mark nonempty saved history unread without changing its activity timestamp. */
  markUnread(): Promise<boolean> {
    return this.serialize(async () => {
      if (!this.data.messages.length) return false;
      if (this.data.header.unread) return true;
      const next = { ...this.data, header: { ...this.data.header, unread: true } };
      await this.write(next);
      this.data = next;
      if (this.pending) this.pending.header.unread = true;
      return true;
    });
  }

  /** Persist pin metadata without changing conversation activity or pending history. */
  setPinned(pinned: boolean): Promise<string | undefined> {
    if (typeof pinned !== "boolean") return Promise.reject(new Error("Invalid pinned state"));
    return this.serialize(async () => {
      const pinnedAt = pinned ? (this.data.header.pinnedAt ?? new Date().toISOString()) : undefined;
      if (pinnedAt === this.data.header.pinnedAt) return pinnedAt;
      const next = { ...this.data, header: { ...this.data.header } };
      if (pinnedAt) next.header.pinnedAt = pinnedAt;
      else delete next.header.pinnedAt;
      await this.write(next);
      this.data = next;
      // A commit can be prepared while this metadata write awaits disk.
      if (this.pending) {
        if (pinnedAt) this.pending.header.pinnedAt = pinnedAt;
        else delete this.pending.header.pinnedAt;
      }
      return pinnedAt;
    });
  }

  /** Store user-message positions without changing activity timestamps or model context. */
  setBookmark(messageIndex: number, bookmarked: boolean): Promise<number[]> {
    if (!Number.isSafeInteger(messageIndex) || messageIndex < 0 || typeof bookmarked !== "boolean")
      return Promise.reject(new Error("Invalid session bookmark"));
    return this.serialize(async () => {
      if (this.data.messages[messageIndex]?.role !== "user")
        throw new Error("Bookmark requires a saved user message");
      const bookmarks = new Set(this.data.header.bookmarks ?? []);
      if (bookmarked) bookmarks.add(messageIndex);
      else bookmarks.delete(messageIndex);
      const value = [...bookmarks].sort((a, b) => a - b);
      const next = { ...this.data, header: { ...this.data.header, bookmarks: value } };
      await this.write(next);
      this.data = next;
      if (this.pending) this.pending.header.bookmarks = [...value];
      return [...value];
    });
  }

  getPromptTimings(): PromptTiming[] {
    return structuredClone((this.pending ?? this.data).header.promptTimings ?? []);
  }

  getRuntimeContexts(): RuntimeContextSnapshot[] {
    return structuredClone((this.pending ?? this.data).header.runtimeContexts ?? []);
  }

  getCompactions(): CompactionCheckpoint[] {
    return structuredClone((this.pending ?? this.data).header.compactions ?? []);
  }

  getSystemPromptCheckpoints(): SystemPromptCheckpoint[] {
    return structuredClone((this.pending ?? this.data).header.systemPromptCheckpoints ?? []);
  }

  registerArtifacts(
    paths: string[],
    protectedRoots: readonly string[] = [],
  ): Promise<SessionArtifact[]> {
    return this.serialize(async () => {
      if (!this.sessionFile) throw new Error("Artifacts require a disk-backed session");
      if (this.pending) throw new Error("Pending session save; call flush first");
      const staged = await stageArtifacts(this.sessionFile, this.getCwd(), paths, [
        getAgentDir(),
        ...protectedRoots,
      ]);
      try {
        await this.saveArtifacts([...(this.data.header.artifacts ?? []), ...staged.artifacts]);
        return structuredClone(staged.artifacts);
      } catch (error) {
        await staged.discard();
        throw error;
      }
    });
  }

  favoriteArtifact(id: string, favorite: boolean): Promise<SessionArtifact | undefined> {
    return this.serialize(async () => {
      const artifacts = structuredClone(this.data.header.artifacts ?? []);
      const artifact = artifacts.find((item) => item.id === id);
      if (!artifact) return;
      if (favorite) artifact.favoritedAt ??= new Date().toISOString();
      else delete artifact.favoritedAt;
      await this.saveArtifacts(artifacts);
      return artifact;
    });
  }

  artifactFile(id: string): Promise<string> | undefined {
    const artifact = this.data.header.artifacts?.find((item) => item.id === id);
    if (artifact && this.sessionFile) return resolveArtifact(this.sessionFile, artifact);
  }

  deleteArtifact(id: string): Promise<boolean> {
    return this.serialize(async () => {
      const artifacts = this.data.header.artifacts ?? [];
      const artifact = artifacts.find((item) => item.id === id);
      if (!artifact || !this.sessionFile) return false;
      const staged = await stageArtifactRemoval(this.sessionFile, artifact);
      try {
        await this.saveArtifacts(artifacts.filter((item) => item.id !== id));
      } catch (error) {
        await staged?.restore();
        throw error;
      }
      // Metadata is committed. A failed unlink can only leave the hidden staging file.
      await staged?.discard().catch(() => undefined);
      return true;
    });
  }

  async copyArtifactAttachment(source: SessionManager, id: string) {
    if (!this.sessionFile) throw new Error("Attachments require a disk-backed session");
    const artifact = source.data.header.artifacts?.find((item) => item.id === id);
    const path = await source.artifactFile(id)?.catch(() => undefined);
    if (!artifact || !path) return;
    return saveArtifactAttachment(this.sessionFile, source.getSessionId(), id, {
      name: artifact.name,
      path,
    });
  }

  async findArtifactAttachment(sourceId: string, id: string) {
    if (this.sessionFile) return findArtifactAttachment(this.sessionFile, sourceId, id);
  }

  async saveUploadedAttachment(
    name: string,
    bytes: AsyncIterable<Uint8Array>,
    signal: AbortSignal,
  ) {
    if (!this.sessionFile) throw new Error("Attachments require a disk-backed session");
    const id = crypto.randomUUID();
    const saved = await saveUploadedAttachment(
      this.sessionFile,
      this.getSessionId(),
      id,
      name,
      bytes,
      signal,
    );
    return { id, ...saved };
  }

  async copyUploadedAttachment(source: SessionManager, id: string, name: string) {
    if (!this.sessionFile) throw new Error("Attachments require a disk-backed session");
    const file = await source.findArtifactAttachment(source.getSessionId(), id);
    if (file?.name !== name) return;
    return saveArtifactAttachment(this.sessionFile, this.getSessionId(), id, file);
  }

  async discardDraftUploads(): Promise<void> {
    if (this.draft && !this.pending && this.sessionFile)
      await discardUploadedAttachments(this.sessionFile, this.getSessionId());
  }

  private async saveArtifacts(artifacts: SessionArtifact[]): Promise<void> {
    const next = { ...this.data, header: { ...this.data.header, artifacts } };
    await this.write(next);
    this.data = next;
    if (this.pending) this.pending.header.artifacts = artifacts;
  }

  getHeader(): SessionHeader {
    const header = structuredClone(this.data.header);

    if (!header.title) {
      const first = titleInputs(this.data.messages)[0];

      if (first) header.title = fallbackTitle(first);
    }

    return header;
  }

  getCwd(): string {
    return realpathSync(this.data.header.cwd);
  }

  getSessionId(): string {
    return this.data.header.id;
  }

  getSessionFile(): string | undefined {
    return this.sessionFile;
  }

  getSessionDir(): string | undefined {
    return this.sessionFile
      ? basename(this.sessionFile) === "meta.json"
        ? dirname(dirname(this.sessionFile))
        : dirname(this.sessionFile)
      : undefined;
  }

  async commit(
    messages: readonly Message[],
    runtimeContexts: readonly RuntimeContextSnapshot[] = this.getRuntimeContexts(),
    promptTimings: readonly PromptTiming[] = this.getPromptTimings(),
    context: {
      compactions?: readonly CompactionCheckpoint[];
      systemPromptCheckpoints?: readonly SystemPromptCheckpoint[];
    } = {},
  ): Promise<void> {
    if (this.pending || this.writing) throw new Error("Pending session save; call flush first");
    validateRuntimeContexts(runtimeContexts, messages);
    validatePromptTimings(promptTimings, messages);
    const compactions = context.compactions ?? this.getCompactions();
    const systemPromptCheckpoints =
      context.systemPromptCheckpoints ?? this.getSystemPromptCheckpoints();
    validateCompactions(compactions, messages);
    validateSystemPromptState(systemPromptCheckpoints, messages);
    const hasNewOutput = messages
      .slice(this.data.messages.length)
      .some((message) => message.role !== "user");

    this.pending = {
      header: {
        ...this.data.header,
        updatedAt: new Date().toISOString(),
        unread: hasNewOutput || this.unread,
        runtimeContexts: runtimeContexts.length ? structuredClone([...runtimeContexts]) : undefined,
        promptTimings: promptTimings.length ? structuredClone([...promptTimings]) : undefined,
        compactions: compactions.length ? structuredClone([...compactions]) : undefined,
        systemPromptCheckpoints: systemPromptCheckpoints.length
          ? structuredClone([...systemPromptCheckpoints])
          : undefined,
      },
      messages: structuredClone([...messages]),
    };
    await this.flush();
  }

  async flush(): Promise<void> {
    if (this.writing) throw new Error("Session save is already running");

    if (!this.pending) return;
    if (this.conflict) throw new SessionVersionConflictError();

    this.writing = true;

    try {
      await this.serialize(async () => {
        validateMessages(this.pending!.messages);
        await this.write(this.pending!);
        this.data = this.pending!;
        this.pending = undefined;
      });
    } catch (error) {
      if (error instanceof SessionVersionConflictError) this.conflict = true;
      throw error;
    } finally {
      this.writing = false;
    }
  }

  async setPlanning(planning: SessionPlanning): Promise<void> {
    validatePlanning(planning);
    if (this.pending || this.writing) throw new Error("Pending session save");
    this.writing = true;
    try {
      await this.serialize(async () => {
        const next = {
          ...this.data,
          header: {
            ...this.data.header,
            planning: structuredClone(planning),
            updatedAt: new Date().toISOString(),
          },
        };
        await this.write(next);
        this.data = next;
      });
    } finally {
      this.writing = false;
    }
  }

  async setModel(model: ModelSelection): Promise<void> {
    if (model.effort !== undefined && !isModelEffort(model.effort))
      throw new Error("Invalid model effort");
    if (this.pending || this.writing) throw new Error("Pending session save");

    this.writing = true;

    try {
      await this.serialize(async () => {
        const next = {
          ...this.data,
          header: {
            ...this.data.header,
            model: {
              provider: model.provider,
              id: model.id,
              ...(model.effort && model.effort !== "default" ? { effort: model.effort } : {}),
            },
            updatedAt: new Date().toISOString(),
          },
        };

        await this.write(next);
        this.data = next;
      });
    } finally {
      this.writing = false;
    }
  }

  async setPermissionPreset(permissionPreset: PermissionPreset): Promise<void> {
    if (!isPermissionPreset(permissionPreset)) throw new Error("Invalid permission preset");
    if (this.pending || this.writing) throw new Error("Pending session save");
    this.writing = true;
    try {
      await this.serialize(async () => {
        const next: SessionData = {
          ...this.data,
          header: {
            ...this.data.header,
            permissionPreset,
            updatedAt: new Date().toISOString(),
          },
        };
        await this.write(next);
        this.data = next;
      });
    } finally {
      this.writing = false;
    }
  }

  async setTitle(title: SessionTitle, accept: () => boolean = () => true): Promise<boolean> {
    if (!validTitle(title)) throw new Error("Invalid session title");
    const value = structuredClone(title);
    return this.serialize(async () => {
      if (!accept()) return false;
      const previous = this.data;
      const next = { ...previous, header: { ...previous.header, title: value } };
      await this.write(next);
      if (!accept()) {
        await this.write(previous);
        return false;
      }
      this.data = next;
      if (this.pending) this.pending.header.title = structuredClone(value);
      return true;
    });
  }

  async waitForWrites(): Promise<void> {
    await this.writes;
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const work = this.writes.then(action);
    this.writes = work.then(
      () => {},
      () => {},
    );
    return work;
  }

  private async write(data: SessionData): Promise<void> {
    if (this.draft && !data.messages.some((message) => message.role === "user")) return;
    const event = {
      operationId: crypto.randomUUID(),
      messageCount: data.messages.length,
      persisted: !!this.sessionFile,
    };
    this.notifyWrite({ type: "session.save.started", ...event });
    try {
      if (this.sessionFile)
        await writeSessionFiles(
          this.sessionFile,
          data,
          this.storage,
          data.messages === this.data.messages,
        );
      this.draft = false;
      this.notifyWrite({ type: "session.save.completed", ...event, outcome: "success" });
    } catch (error) {
      this.notifyWrite({
        type: "session.save.completed",
        ...event,
        outcome: "error",
        error: String(error),
      });
      throw error;
    }
  }
}

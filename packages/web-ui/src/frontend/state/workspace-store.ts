import { create } from "zustand";

import { removeSessionPanels } from "./panel-tabs-store";
import { readPreference, writePreference } from "../lib/preferences";
import type { PromptImage } from "../../shared/prompt-images";
import type { PromptFile } from "../../shared/prompt-files";
import type { ArtifactRef } from "../../shared/artifacts";

type SessionSelection = { id: string; workspaceId: string | null };

type WorkspaceState = {
  active?: SessionSelection;
  messageJump?: { id: string; index: number };
  /** The current selection object changes whenever the user opens a chat. */
  readReceiptPausedFor?: SessionSelection;
  drafts: Record<string, string>;
  images: Record<string, PromptImage[]>;
  files: Record<string, PromptFile[]>;
  artifactAttachments: Record<string, ArtifactRef[]>;
  attachArtifacts(id: string, files: ArtifactRef[]): void;
  skills: Record<string, Array<{ id: string; name: string }>>;
  selectSkill(id: string, skill: { id: string; name: string }): void;
  removeSkill(id: string, skillId?: string): void;
  attachFiles(id: string, files: PromptFile[]): void;
  attach(id: string, images: PromptImage[]): void;
  automation: boolean;
  showAutomation(open: boolean): void;
  artifactsOpen: boolean;
  showArtifacts(): void;
  hideArtifacts(): void;
  sidebar: boolean;
  open(session: SessionSelection, messageIndex?: number): void;
  draft(id: string, text: string): void;
  removeProject(id: string): void;
  removeSessions(ids: string[]): void;
  draftProjects: Record<string, string | null>;
  moveDraft(from: string, to: SessionSelection): void;
  expanded: Record<string, boolean>;
  expand(id: string, expanded: boolean): void;
  toggleSidebar(open: boolean): void;
};

const savedActive = readPreference<unknown>("activeSession", undefined);
const active: SessionSelection | undefined =
  savedActive &&
  typeof savedActive === "object" &&
  "id" in savedActive &&
  typeof savedActive.id === "string" &&
  savedActive.id &&
  "workspaceId" in savedActive &&
  (savedActive.workspaceId === null ||
    (typeof savedActive.workspaceId === "string" && savedActive.workspaceId))
    ? { id: savedActive.id, workspaceId: savedActive.workspaceId }
    : undefined;
const savedDrafts = readPreference<Record<string, unknown>>("drafts", {});
const drafts = Object.fromEntries(
  Object.entries(savedDrafts ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  ),
);

export const useWorkspace = create<WorkspaceState>((set) => ({
  active,
  drafts,
  images: {},
  skills: Object.fromEntries(
    Object.entries(readPreference<Record<string, unknown>>("draftSkills", {}) ?? {}).filter(
      (entry): entry is [string, Array<{ id: string; name: string }>] =>
        Array.isArray(entry[1]) &&
        entry[1].length <= 8 &&
        entry[1].every(
          (row) =>
            row &&
            typeof row.name === "string" &&
            typeof row.id === "string" &&
            /^[a-f0-9]{24}$/.test(row.id),
        ),
    ),
  ),
  selectSkill: (id, skill) =>
    set((state) => ({
      skills: {
        ...state.skills,
        [id]: [...(state.skills[id] ?? []).filter((row) => row.id !== skill.id), skill].slice(0, 8),
      },
    })),
  removeSkill: (id, skillId) =>
    set((state) => ({
      skills: {
        ...state.skills,
        [id]: skillId ? (state.skills[id] ?? []).filter((row) => row.id !== skillId) : [],
      },
    })),
  files: {},
  artifactAttachments: {},
  attachArtifacts: (id, files) =>
    set((state) => ({
      artifactAttachments: { ...state.artifactAttachments, [id]: files },
    })),
  attachFiles: (id, files) => set((state) => ({ files: { ...state.files, [id]: files } })),
  attach: (id, images) =>
    set((state) => ({
      images: { ...state.images, [id]: images },
    })),
  draftProjects: readPreference<Record<string, string>>("draftProjects", {}),
  moveDraft: (from, to) =>
    set((state) => ({
      drafts: { ...state.drafts, [from]: "", [to.id]: state.drafts[from] ?? "" },
      images: { ...state.images, [from]: [], [to.id]: state.images[from] ?? [] },
      files: { ...state.files, [from]: [], [to.id]: state.files[from] ?? [] },
      artifactAttachments: {
        ...state.artifactAttachments,
        [from]: [],
        [to.id]: state.artifactAttachments[from] ?? [],
      },
      skills: { ...state.skills, [from]: [], [to.id]: [] },
      draftProjects: { ...state.draftProjects, [to.id]: to.workspaceId },
    })),
  expanded: readPreference<Record<string, boolean>>("expanded", {}),
  expand: (id, expanded) => set((state) => ({ expanded: { ...state.expanded, [id]: expanded } })),
  automation: false,
  showAutomation: (automation) => set({ automation, artifactsOpen: false, sidebar: false }),
  artifactsOpen: false,
  showArtifacts: () => set({ artifactsOpen: true, automation: false, sidebar: false }),
  hideArtifacts: () => set({ artifactsOpen: false }),
  sidebar: false,
  open: (session, messageIndex) =>
    set((state) => ({
      automation: false,
      artifactsOpen: false,
      active: { id: session.id, workspaceId: session.workspaceId },
      messageJump: messageIndex === undefined ? undefined : { id: session.id, index: messageIndex },
      readReceiptPausedFor: undefined,
      sidebar: false,
      draftProjects: { ...state.draftProjects, [session.id]: session.workspaceId },
    })),
  draft: (id, text) =>
    set((state) => ({
      drafts: { ...state.drafts, [id]: text },
    })),
  removeProject: (id) =>
    set((state) => {
      const removed = Object.keys(state.draftProjects).filter(
        (key) => state.draftProjects[key] === id,
      );
      if (state.active?.workspaceId === id) removed.push(state.active.id);
      removeSessionPanels(removed);

      return {
        active: state.active?.workspaceId === id ? undefined : state.active,
        drafts: Object.fromEntries(
          Object.entries(state.drafts).filter(([id]) => !removed.includes(id)),
        ),
        images: Object.fromEntries(
          Object.entries(state.images).filter(([key]) => !removed.includes(key)),
        ),
        files: Object.fromEntries(
          Object.entries(state.files).filter(([key]) => !removed.includes(key)),
        ),
        artifactAttachments: Object.fromEntries(
          Object.entries(state.artifactAttachments).filter(([key]) => !removed.includes(key)),
        ),
        skills: Object.fromEntries(
          Object.entries(state.skills).filter(([key]) => !removed.includes(key)),
        ),
        draftProjects: Object.fromEntries(
          Object.entries(state.draftProjects).filter(([id]) => !removed.includes(id)),
        ),
      };
    }),
  removeSessions: (ids) => {
    removeSessionPanels(ids);
    set((state) => ({
      active: state.active && ids.includes(state.active.id) ? undefined : state.active,
      drafts: Object.fromEntries(Object.entries(state.drafts).filter(([id]) => !ids.includes(id))),
      images: Object.fromEntries(Object.entries(state.images).filter(([id]) => !ids.includes(id))),
      files: Object.fromEntries(Object.entries(state.files).filter(([id]) => !ids.includes(id))),
      artifactAttachments: Object.fromEntries(
        Object.entries(state.artifactAttachments).filter(([id]) => !ids.includes(id)),
      ),
      skills: Object.fromEntries(Object.entries(state.skills).filter(([id]) => !ids.includes(id))),
      draftProjects: Object.fromEntries(
        Object.entries(state.draftProjects).filter(([id]) => !ids.includes(id)),
      ),
    }));
  },
  toggleSidebar: (sidebar) => set({ sidebar }),
}));

useWorkspace.subscribe((state, previous) => {
  if (state.active !== previous.active) writePreference("activeSession", state.active ?? null);
  if (state.drafts !== previous.drafts) writePreference("drafts", state.drafts);
  if (state.skills !== previous.skills) writePreference("draftSkills", state.skills);

  if (state.draftProjects !== previous.draftProjects)
    writePreference("draftProjects", state.draftProjects);

  if (state.expanded !== previous.expanded) writePreference("expanded", state.expanded);
});

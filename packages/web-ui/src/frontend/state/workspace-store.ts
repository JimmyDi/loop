import { create } from "zustand";

import {
  type DraftSkill,
  insertDraftSkill,
  readDraftSkills,
  shiftDraftSkills,
} from "./draft-skills";

import { readActiveSession, readDrafts } from "./workspace-preferences";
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
  skills: Record<string, DraftSkill[]>;
  selectSkill(id: string, skill: DraftSkill): void;
  insertSkill(id: string, skill: DraftSkill, start: number, end: number): boolean;
  removeSkill(id: string, skillId?: string): void;
  attachFiles(id: string, files: PromptFile[]): void;
  attach(id: string, images: PromptImage[]): void;
  automation: boolean;
  showAutomation(open: boolean): void;
  knowledgeOpen: boolean;
  showKnowledge(open: boolean): void;
  artifactsOpen: boolean;
  showArtifacts(): void;
  hideArtifacts(): void;
  sidebar: boolean;
  open(session: SessionSelection, messageIndex?: number): void;
  draft(id: string, text: string, followingSkills?: string[]): void;
  removeProject(id: string): void;
  removeSessions(ids: string[]): void;
  draftProjects: Record<string, string | null>;
  moveDraft(from: string, to: SessionSelection): void;
  expanded: Record<string, boolean>;
  expand(id: string, expanded: boolean): void;
  toggleSidebar(open: boolean): void;
};

const closedPages = { automation: false, artifactsOpen: false, knowledgeOpen: false };

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  active: readActiveSession(),
  drafts: readDrafts(),
  images: {},
  skills: readDraftSkills(),
  selectSkill: (id, skill) =>
    set((state) => ({
      skills: {
        ...state.skills,
        [id]: (state.skills[id] ?? []).some((row) => row.id === skill.id)
          ? (state.skills[id] ?? [])
          : [...(state.skills[id] ?? []), skill].slice(0, 8),
      },
    })),
  insertSkill: (id, skill, start, end) => {
    const { drafts, skills } = get();
    const result = insertDraftSkill(drafts[id] ?? "", skills[id] ?? [], skill, start, end);
    if (!result) return false;
    set({ drafts: { ...drafts, [id]: result.text }, skills: { ...skills, [id]: result.skills } });
    return true;
  },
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
  ...closedPages,
  sidebar: false,
  showKnowledge: (knowledgeOpen) => set({ ...closedPages, knowledgeOpen, sidebar: false }),
  showAutomation: (automation) => set({ ...closedPages, automation, sidebar: false }),
  showArtifacts: () => set({ ...closedPages, artifactsOpen: true, sidebar: false }),
  hideArtifacts: () => set({ artifactsOpen: false }),
  open: (session, messageIndex) =>
    set((state) => ({
      ...closedPages,
      sidebar: false,
      active: { id: session.id, workspaceId: session.workspaceId },
      messageJump: messageIndex === undefined ? undefined : { id: session.id, index: messageIndex },
      readReceiptPausedFor: undefined,
      draftProjects: { ...state.draftProjects, [session.id]: session.workspaceId },
    })),
  draft: (id, text, followingSkills) =>
    set((state) => ({
      drafts: { ...state.drafts, [id]: text },
      ...(followingSkills?.length
        ? {
            skills: {
              ...state.skills,
              [id]: shiftDraftSkills(
                state.skills[id] ?? [],
                followingSkills,
                text.length - (state.drafts[id]?.length ?? 0),
              ),
            },
          }
        : {}),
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
  for (const key of ["drafts", "skills", "draftProjects", "expanded"] as const) {
    if (state[key] !== previous[key])
      writePreference(key === "skills" ? "draftSkills" : key, state[key]);
  }
  if (state.active !== previous.active) writePreference("activeSession", state.active ?? null);
});

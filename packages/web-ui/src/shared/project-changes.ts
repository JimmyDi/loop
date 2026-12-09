export type ProjectChangeLayer = "staged" | "unstaged" | "untracked";

export type ProjectChange = {
  path: string;
  previousPath?: string;
  layer: ProjectChangeLayer;
  status: string;
  additions: number | null;
  deletions: number | null;
};

export type ProjectChanges =
  | { kind: "ready"; changes: ProjectChange[] }
  | { kind: "not-repository" | "git-unavailable" | "too-large" };

export type ProjectChangeDiff =
  | { kind: "text"; text: string }
  | { kind: "binary" | "too-large" | "unavailable" };

export type ProjectChangeLayer = "staged" | "unstaged" | "untracked";

export type ProjectChange = {
  path: string;
  previousPath?: string;
  layer: ProjectChangeLayer | "committed";
  status: string;
  additions: number | null;
  deletions: number | null;
};

export type ProjectChanges =
  | { kind: "ready"; changes: ProjectChange[] }
  | { kind: "not-repository" | "git-unavailable" | "too-large" | "history-unavailable" };

export type ProjectChangeDiff =
  | { kind: "text"; text: string }
  | { kind: "binary" | "too-large" | "unavailable" };

export type ProjectChangeScope =
  | "uncommitted"
  | "unstaged"
  | "staged"
  | "branch"
  | { commit: string; title: string };

export type ProjectChangeCommit = { id: string; title: string; date: string };
export type ProjectChangePull = {
  number: number;
  title: string;
  head: string;
  base: string;
  url: string;
};
export type ProjectChangePulls =
  | { kind: "ready"; pulls: ProjectChangePull[] }
  | { kind: "unsupported" | "unavailable" };

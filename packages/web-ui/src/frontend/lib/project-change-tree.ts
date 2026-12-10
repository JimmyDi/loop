import type { ProjectChange } from "../../shared/project-changes";
import type { ProjectFileEntry } from "../../shared/project-files";
import { buildTreeRows } from "./project-tree";

export const totalProjectChanges = (changes: readonly ProjectChange[]) => ({
  additions: changes.reduce<number | null>(
    (sum, row) => (row.additions === null ? sum : (sum ?? 0) + row.additions),
    null,
  ),
  deletions: changes.reduce<number | null>(
    (sum, row) => (row.deletions === null ? sum : (sum ?? 0) + row.deletions),
    null,
  ),
});

export const buildProjectChangeTree = (changes: readonly ProjectChange[]) => {
  const directories = new Map<string, Map<string, ProjectFileEntry>>();
  const files = new Map<string, ProjectChange[]>();
  for (const change of changes) {
    const parts = change.path.split("/");
    let parent = "";
    for (const [index, name] of parts.entries()) {
      const kind = index === parts.length - 1 ? "file" : "directory";
      const group = directories.get(parent) ?? new Map<string, ProjectFileEntry>();
      group.set(kind + ":" + name, { name, kind });
      directories.set(parent, group);
      parent = parent ? parent + "/" + name : name;
    }
    const entries = files.get(change.path) ?? [];
    entries.push(change);
    files.set(change.path, entries);
  }
  const sorted = new Map(
    [...directories].map(([path, entries]) => [
      path,
      [...entries.values()].sort((a, b) =>
        a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1,
      ),
    ]),
  );
  return {
    files,
    rows: (closed: ReadonlySet<string>) =>
      buildTreeRows(new Set([...sorted.keys()].filter((path) => !closed.has(path))), (path) => ({
        entries: sorted.get(path) ?? [],
      })),
  };
};

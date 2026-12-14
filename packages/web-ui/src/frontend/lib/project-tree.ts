import type { ProjectFileEntry } from "../../shared/project-files";

export type ProjectTreeRow = {
  path: string;
  name: string;
  kind: "directory" | "file" | "more";
  depth: number;
  expanded: boolean;
  position: number;
  size: number;
  count?: number;
  matched?: readonly [number, number][];
};

type Directory = { entries: readonly ProjectFileEntry[]; truncated?: boolean };

export const parentPath = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

export const ancestorPaths = (path: string): string[] => {
  const paths: string[] = [];
  for (let parent = parentPath(path); parent; parent = parentPath(parent)) paths.unshift(parent);
  return paths;
};

export const buildTreeRows = (
  expanded: ReadonlySet<string>,
  directory: (path: string) => Directory | undefined,
): ProjectTreeRow[] => {
  const rows: ProjectTreeRow[] = [];
  const visit = (parent: string, depth: number) => {
    const data = directory(parent);
    if (!data) return;
    const size = data.entries.length + Number(!!data.truncated);
    for (const [index, entry] of data.entries.entries()) {
      const path = parent ? parent + "/" + entry.name : entry.name;
      const open = entry.kind === "directory" && expanded.has(path);
      rows.push({ ...entry, path, depth, expanded: open, position: index + 1, size });
      if (open) visit(path, depth + 1);
    }
    if (data.truncated) {
      rows.push({
        path: "\0" + parent,
        name: parent,
        kind: "more",
        depth,
        expanded: false,
        position: size,
        size,
      });
    }
  };
  visit("", 1);
  return rows;
};

const highlight = (name: string, term: string): [number, number][] => {
  const ranges: [number, number][] = [];
  if (!term) return ranges;
  const folded = name.toLowerCase();
  // Map case-folded offsets back to the original UTF-16 string when casing expands a character.
  const originalOffset = (offset: number) => {
    if (folded.length === name.length) return offset;
    let foldedOffset = 0;
    let original = 0;
    for (const char of name) {
      if (foldedOffset >= offset) break;
      foldedOffset += char.toLowerCase().length;
      original += char.length;
    }
    return original;
  };
  for (
    let start = folded.indexOf(term);
    start !== -1;
    start = folded.indexOf(term, start + term.length)
  ) {
    const end = originalOffset(start + term.length);
    const from = originalOffset(start);
    if (end > from) ranges.push([from, end]);
  }
  return ranges;
};

export const buildSearchRows = (
  paths: readonly string[],
  term: string,
  collapsed: ReadonlySet<string>,
): ProjectTreeRow[] => {
  const groups = new Map<string, Map<string, ProjectFileEntry>>();
  const counts = new Map<string, number>();
  for (const path of paths) {
    const parts = path.split("/");
    let parent = "";
    for (const [index, name] of parts.entries()) {
      const kind = index === parts.length - 1 ? "file" : "directory";
      const group = groups.get(parent) ?? new Map<string, ProjectFileEntry>();
      group.set(name, { name, kind });
      groups.set(parent, group);
      parent = parent ? parent + "/" + name : name;
      if (kind === "directory") counts.set(parent, (counts.get(parent) ?? 0) + 1);
    }
  }
  const expanded = new Set([...counts.keys()].filter((path) => !collapsed.has(path)));
  return buildTreeRows(expanded, (path) => {
    const entries = groups.get(path);
    return entries && { entries: [...entries.values()] };
  }).map((row) => {
    const nameStart = row.path.length - row.name.length;
    const matched = highlight(row.path, term).flatMap(([start, end]): [number, number][] =>
      end > nameStart ? [[Math.max(0, start - nameStart), end - nameStart]] : [],
    );
    return { ...row, count: counts.get(row.path), matched };
  });
};

export const toggleTreePath = (current: ReadonlySet<string>, path: string) => {
  const next = new Set(current);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  return next;
};

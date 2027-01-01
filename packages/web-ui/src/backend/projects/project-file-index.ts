import type { ProjectFileSearch } from "../../shared/project-files";
import { HttpError } from "../http/errors";
import { listProjectDirectory } from "./project-files";

const ignoredDirectories = new Set([
  ".git",
  ".next",
  ".tools",
  "coverage",
  "dist",
  "node_modules",
  "target",
  "vendor",
]);
const matchLimit = 500;
const entryLimit = 200_000;
const ttl = 30_000;
const projectLimit = 2;
const queryLimit = 16;

type IndexedFile = { path: string; folded: string; nameStart: number };
type FileIndex = {
  files: IndexedFile[];
  truncated: boolean;
  queries: Map<string, ProjectFileSearch>;
};
type CacheEntry = { pending: Promise<FileIndex>; expires: number };

const indexes = new Map<string, CacheEntry>();

const buildIndex = async (root: string): Promise<FileIndex> => {
  const files: IndexedFile[] = [];
  const directories = [""];
  let entries = 0;
  let truncated = false;
  const read = async (path: string) => {
    try {
      const directory = await listProjectDirectory(root, path, { limit: Infinity });
      return { path, entries: directory.entries };
    } catch (error) {
      if (!path || !(error instanceof HttpError) || error.code !== "project_file_not_found")
        throw error;
      truncated = true;
    }
  };
  scan: while (directories.length) {
    const batch = await Promise.all(directories.splice(-32).map(read));
    for (const directory of batch) {
      if (!directory) continue;
      for (const entry of directory.entries) {
        if (entry.kind === "directory" && ignoredDirectories.has(entry.name)) continue;
        if (entries++ === entryLimit) {
          truncated = true;
          break scan;
        }
        const path = directory.path ? directory.path + "/" + entry.name : entry.name;
        if (entry.kind === "directory") directories.push(path);
        else
          files.push({
            path,
            folded: path.toLowerCase(),
            nameStart: path.length - entry.name.length,
          });
      }
    }
  }
  files.sort(
    (a, b) => a.path.localeCompare(b.path) || (a.path < b.path ? -1 : Number(a.path !== b.path)),
  );
  return { files, truncated, queries: new Map() };
};

const getIndex = (root: string) => {
  const cached = indexes.get(root);
  indexes.delete(root);
  if (cached && cached.expires > Date.now()) {
    indexes.set(root, cached);
    return cached.pending;
  }
  const entry: CacheEntry = {
    expires: Infinity,
    pending: buildIndex(root),
  };
  indexes.set(root, entry);
  void entry.pending.then(
    () => {
      entry.expires = Date.now() + ttl;
    },
    () => {
      if (indexes.get(root) === entry) indexes.delete(root);
    },
  );
  if (indexes.size > projectLimit) {
    const oldest = indexes.keys().next().value!;
    // Evicted requests can finish for their existing callers without retaining a cached index.
    indexes.delete(oldest);
  }
  return entry.pending;
};

const waitForIndex = (pending: Promise<FileIndex>, signal: AbortSignal): Promise<FileIndex> =>
  new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    void pending.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });

export const searchProjectFiles = async (
  root: string,
  filter: string,
  signal: AbortSignal,
): Promise<ProjectFileSearch> => {
  signal.throwIfAborted();
  const index = await waitForIndex(getIndex(root), signal);
  signal.throwIfAborted();
  const term = filter.trim().toLowerCase();
  if (!term) return { paths: [], total: 0, truncated: false };

  // Keep recent hits and misses only for the lifetime of this index.
  const { queries } = index;
  const result = queries.get(term) ?? matchFiles(index, term);
  queries.delete(term);
  queries.set(term, result);
  if (queries.size > queryLimit) queries.delete(queries.keys().next().value!);
  return { ...result, paths: result.paths.slice() };
};

const matchFiles = (index: FileIndex, term: string): ProjectFileSearch => {
  const rank0: string[] = [];
  const rank1: string[] = [];
  const rank2: string[] = [];
  let total = 0;
  for (let i = 0; i < index.files.length; i++) {
    const file = index.files[i]!;
    const pos = file.folded.indexOf(term);
    if (pos < 0) continue;
    total++;
    const { nameStart } = file;
    if (pos === nameStart || (pos < nameStart && file.folded.startsWith(term, nameStart))) {
      if (rank0.length < matchLimit) rank0.push(file.path);
    } else if (pos > nameStart || file.folded.indexOf(term, nameStart) >= 0) {
      if (rank1.length < matchLimit) rank1.push(file.path);
    } else if (rank2.length < matchLimit) {
      rank2.push(file.path);
    }
  }
  return {
    paths: [...rank0, ...rank1, ...rank2].slice(0, matchLimit),
    total,
    truncated: index.truncated || total > matchLimit,
  };
};

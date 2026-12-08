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

type IndexedFile = { path: string; folded: string; name: string };
type FileIndex = { files: IndexedFile[]; truncated: boolean };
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
        else files.push({ path, folded: path.toLowerCase(), name: entry.name.toLowerCase() });
      }
    }
  }
  files.sort(
    (a, b) => a.path.localeCompare(b.path) || (a.path < b.path ? -1 : Number(a.path !== b.path)),
  );
  return { files, truncated };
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
  const ranked: string[][] = [[], [], []];
  let total = 0;
  for (const file of index.files) {
    const rank = file.name.startsWith(term)
      ? 0
      : file.name.includes(term)
        ? 1
        : file.folded.includes(term)
          ? 2
          : -1;
    if (rank < 0) continue;
    total++;
    if (ranked[rank].length < matchLimit) ranked[rank].push(file.path);
  }
  return {
    paths: ranked.flat().slice(0, matchLimit),
    total,
    truncated: index.truncated || total > matchLimit,
  };
};

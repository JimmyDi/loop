import { type UseQueryResult, useQueries } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import type { ProjectDirectory, ProjectFileEntry } from "../../shared/project-files";
import { api } from "../lib/api";
import { projectFilesUrl } from "../lib/project-files";
import {
  type ProjectTreeRow,
  ancestorPaths,
  buildTreeRows,
  toggleTreePath,
} from "../lib/project-tree";

const directoryResults = (results: UseQueryResult<ProjectDirectory>[]) =>
  results.map(({ data, isPending, error, refetch }) => ({ data, isPending, error, refetch }));

export const useProjectTree = (sessionId: string, visible: boolean) => {
  const [expanded, setExpanded] = useState(new Set<string>());
  const [offsets, setOffsets] = useState(new Map<string, number[]>());
  const pages = useMemo(() => {
    const paths = [
      "",
      ...[...expanded].filter((path) => ancestorPaths(path).every((part) => expanded.has(part))),
    ];
    return paths.flatMap((path) => (offsets.get(path) ?? [0]).map((offset) => ({ path, offset })));
  }, [expanded, offsets]);
  const queries = useQueries({
    combine: directoryResults,
    queries: pages.map(({ path, offset }) => ({
      queryKey: ["project-directory", sessionId, path, offset],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<ProjectDirectory>(projectFilesUrl(sessionId, "", path, offset), { signal }),
      enabled: visible,
      gcTime: 300_000,
      staleTime: 5_000,
      retry: false as const,
    })),
  });
  const directories = useMemo(() => {
    const directories = new Map<
      string,
      {
        entries: ProjectFileEntry[];
        loaded: boolean;
        truncated: boolean;
        nextOffset: number;
        pending: boolean;
        error: Error | null;
        retry: () => void;
      }
    >();
    for (const [index, { path, offset }] of pages.entries()) {
      const query = queries[index];
      const prior = directories.get(path);
      if (prior && (!prior.loaded || prior.nextOffset !== offset || !prior.truncated)) continue;
      const entries = prior?.entries ?? [];
      if (query.data) {
        const seen = new Set(entries.map((entry) => entry.name));
        for (const entry of query.data.entries) if (!seen.has(entry.name)) entries.push(entry);
      }
      directories.set(path, {
        entries,
        loaded: !!(query.data || prior?.loaded),
        truncated: query.data?.truncated ?? prior?.truncated ?? false,
        nextOffset: offset + (query.data?.entries.length ?? 0),
        pending: query.isPending,
        error: query.error,
        retry: () => void query.refetch(),
      });
    }
    return directories;
  }, [pages, queries]);
  const rows = useMemo(
    () => buildTreeRows(expanded, (path) => directories.get(path)),
    [expanded, directories],
  );
  const loadMore = (path: string) => {
    const directory = directories.get(path);
    if (!directory?.truncated || directory.pending) return;
    if (directory.error) {
      directory.retry();
      return;
    }
    setOffsets((current) => {
      const offsets = current.get(path) ?? [0];
      if (offsets.includes(directory.nextOffset)) return current;
      return new Map(current).set(path, [...offsets, directory.nextOffset]);
    });
  };
  return {
    directories,
    rows,
    loadMore,
    status: (row: ProjectTreeRow) => {
      if (row.kind === "file" || (row.kind === "directory" && !row.expanded)) return;
      const data = directories.get(row.kind === "more" ? row.name : row.path);
      if (data?.error) return "error";
      if (data?.pending && (!data.loaded || row.kind === "more")) return "pending";
      if (row.kind === "directory" && data?.loaded && !data.entries.length) return "empty";
    },
    activate: (row: ProjectTreeRow, toggleOnly: boolean) => {
      if (row.kind === "more") loadMore(row.name);
      else {
        const data = directories.get(row.path);
        if (!toggleOnly && row.expanded && data?.error && !data.loaded) data.retry();
        else setExpanded((current) => toggleTreePath(current, row.path));
      }
    },
    reveal: (path: string) =>
      setExpanded((current) => new Set([...current, ...ancestorPaths(path)])),
    collapse: () => setExpanded(new Set()),
  };
};

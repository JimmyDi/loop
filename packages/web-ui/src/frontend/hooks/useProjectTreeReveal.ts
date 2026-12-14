import { useEffect } from "react";

import { type ProjectTreeRow, ancestorPaths, parentPath } from "../lib/project-tree";
import type { useProjectFileFilter } from "./useProjectFileFilter";
import type { useProjectTree } from "./useProjectTree";

export const useProjectTreeReveal = ({
  locate,
  filter,
  browse,
  focusPath,
  setFocusPath,
  setMissing,
  ready,
  rows,
  reset,
}: {
  locate?: { path: string };
  filter: ReturnType<typeof useProjectFileFilter>;
  browse: ReturnType<typeof useProjectTree>;
  focusPath?: string;
  setFocusPath(value: string | undefined): void;
  setMissing(value: boolean): void;
  ready: boolean;
  rows: readonly ProjectTreeRow[];
  reset(): void;
}) => {
  useEffect(() => {
    if (!locate) return;
    filter.setValue("");
    setMissing(false);
    if (locate.path) {
      browse.reveal(locate.path);
      setFocusPath(locate.path);
    } else {
      setFocusPath(undefined);
      reset();
    }
    // A locate request runs once, independent of query and scroll updates.
  }, [locate]);
  useEffect(() => {
    if (!focusPath || filter.active || !ready || rows.some((row) => row.path === focusPath)) return;
    for (const child of [...ancestorPaths(focusPath), focusPath]) {
      const folder = parentPath(child);
      const data = browse.directories.get(folder);
      if (data?.error) {
        setMissing(true);
        setFocusPath(undefined);
        return;
      }
      if (!data?.loaded || data.pending) return;
      if (data.entries.some((entry) => entry.name === child.split("/").at(-1))) continue;
      if (data.truncated) browse.loadMore(folder);
      else {
        setMissing(true);
        setFocusPath(undefined);
      }
      return;
    }
  });
};

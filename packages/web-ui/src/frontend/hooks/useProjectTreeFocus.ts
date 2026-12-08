import { useLayoutEffect, useRef, useState } from "react";

import type { ProjectTreeRow } from "../lib/project-tree";
import type { useVirtualTree } from "./useVirtualTree";

export const useProjectTreeFocus = (
  rows: readonly ProjectTreeRow[],
  window: ReturnType<typeof useVirtualTree>,
  mode: "browse" | "search",
  reveal: string | undefined,
  onRevealed: () => void,
) => {
  const elements = useRef(new Map<string, HTMLDivElement>());
  const [focused, setFocused] = useState<Partial<Record<"browse" | "search", string>>>({});
  const pendingFocus = useRef<string | undefined>(undefined);
  const anchor = useRef<{ path: string; offset: number; top: number } | undefined>(undefined);
  const active = rows.findIndex((row) => row.path === focused[mode]);
  const tabStop = active >= 0 ? active : window.start;
  const indexes = Array.from(
    { length: Math.max(0, window.end - window.start) },
    (_, index) => window.start + index,
  );
  if (active >= 0 && !indexes.includes(active)) {
    if (indexes.length === 60) indexes.pop();
    indexes.push(active);
    indexes.sort((a, b) => a - b);
  }

  const focusRow = (index: number) => {
    const row = rows[index];
    if (!row) return;
    setFocused((previous) => ({ ...previous, [mode]: row.path }));
    window.reveal(index);
    const element = elements.current.get(row.path);
    if (element) element.focus({ preventScroll: true });
    else pendingFocus.current = row.path;
  };
  useLayoutEffect(() => {
    const index = reveal === undefined ? -1 : rows.findIndex((row) => row.path === reveal);
    if (index < 0) return;
    focusRow(index);
    onRevealed();
  });
  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    const element = pending === undefined ? undefined : elements.current.get(pending);
    if (!element) return;
    element.focus({ preventScroll: true });
    pendingFocus.current = undefined;
  });
  useLayoutEffect(() => {
    const saved = anchor.current;
    if (!saved) return;
    anchor.current = undefined;
    if (window.top !== saved.top) return;
    const index = rows.findIndex((row) => row.path === saved.path);
    if (index >= 0) window.move(index * window.rowHeight - saved.offset);
  }, [rows, window]);

  return {
    elements,
    indexes,
    tabStop,
    focusRow,
    setFocus: (path: string) =>
      setFocused((previous) =>
        previous[mode] === path ? previous : { ...previous, [mode]: path },
      ),
    anchorRow: (path: string, index: number) => {
      anchor.current = { path, offset: index * window.rowHeight - window.top, top: window.top };
    },
  };
};

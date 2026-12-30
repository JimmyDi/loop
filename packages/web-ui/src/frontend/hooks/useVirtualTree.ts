import { useLayoutEffect, useRef, useState } from "react";

const defaultHeight = 30;
const maximumRows = 60;
const defaultVisible = 40;

export const treeWindow = (
  count: number,
  top: number,
  height: number,
  rowHeight: number,
  overscan = 10,
) => {
  const first = Math.min(Math.max(0, count - 1), Math.floor(top / rowHeight));
  const visible = Math.min(maximumRows, Math.ceil((height + (top % rowHeight)) / rowHeight));
  const buffer = Math.min(2 * overscan, maximumRows - visible);
  const start = Math.max(0, first - Math.floor(buffer / 2));
  const end = Math.min(count, first + visible + Math.ceil(buffer / 2));
  return { start, end };
};

export const useVirtualTree = (
  scroll: React.RefObject<HTMLElement | null>,
  mode: string,
  count: number,
  ready: boolean,
) => {
  const header = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const [top, setTop] = useState(0);
  const [size, setSize] = useState({ row: defaultHeight, height: defaultHeight * defaultVisible });
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const measure = () => {
      if (!element.clientHeight) return;
      const preferredRow =
        Number.parseFloat(
          window.getComputedStyle(element).getPropertyValue("--project-row-height"),
        ) || defaultHeight;
      const height = Math.max(
        preferredRow,
        element.clientHeight - (header.current?.offsetHeight ?? 0),
      );
      // Leave room for a partially visible row and a focused row outside the window.
      const row = Math.max(preferredRow, Math.ceil(height / (maximumRows - 2)));
      setSize((old) => (old.row === row && old.height === height ? old : { row, height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (header.current) observer.observe(header.current);
    return () => observer.disconnect();
  }, [scroll]);
  useLayoutEffect(() => {
    if (!ready || !scroll.current) return;
    scroll.current.scrollTop = positions.current.get(mode) ?? 0;
    setTop(scroll.current.scrollTop);
  }, [mode, ready, scroll]);

  const move = (next: number) => {
    if (!scroll.current) return;
    scroll.current.scrollTop = Math.max(0, next);
    const actual = scroll.current.scrollTop;
    if (ready) positions.current.set(mode, actual);
    setTop(actual);
  };
  return {
    ...treeWindow(count, top, size.height, size.row),
    rowHeight: size.row,
    header,
    top,
    move,
    resetMode: (target: string) => {
      positions.current.delete(target);
      if (mode === target) move(0);
    },
    onScroll: (event: React.UIEvent<HTMLElement>) => {
      if (!ready) return;
      positions.current.set(mode, event.currentTarget.scrollTop);
      setTop(event.currentTarget.scrollTop);
    },
    reveal: (index: number) => {
      const rowTop = index * size.row;
      if (rowTop < top) move(rowTop);
      else if (rowTop + size.row > top + size.height) move(rowTop + size.row - size.height);
    },
  };
};

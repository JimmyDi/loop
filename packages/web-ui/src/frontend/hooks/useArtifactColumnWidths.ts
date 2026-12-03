import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";

import { readPreference, writePreference } from "../lib/preferences";

export const artifactColumns = {
  name: { initial: 300, min: 140, max: 720 },
  type: { initial: 112, min: 80, max: 260 },
  date: { initial: 120, min: 96, max: 260 },
  size: { initial: 82, min: 66, max: 220 },
};

type Column = keyof typeof artifactColumns;
type Widths = Record<Column, number>;
const clamp = (column: Column, value: unknown) => {
  const { initial, min, max } = artifactColumns[column];
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : initial;
};

export const useArtifactColumnWidths = () => {
  const [widths, setWidths] = useState<Widths>(() => {
    const saved = readPreference<Partial<Widths> | null>("artifactColumnWidths", null);
    return {
      name: clamp("name", saved?.name),
      type: clamp("type", saved?.type),
      date: clamp("date", saved?.date),
      size: clamp("size", saved?.size),
    };
  });
  const drag = useRef<{ id: number; x: number; width: number }>(undefined);
  useEffect(() => writePreference("artifactColumnWidths", widths), [widths]);

  const resize = (column: Column, width: number) => {
    const next = clamp(column, width);
    setWidths((previous) =>
      previous[column] === next ? previous : { ...previous, [column]: next },
    );
  };
  const start = (column: Column, event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    const width =
      event.currentTarget.parentElement?.getBoundingClientRect().width || widths[column];
    drag.current = { id: event.pointerId, x: event.clientX, width };
  };
  const move = (column: Column, event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (current?.id === event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId))
      resize(column, current.width + event.clientX - current.x);
  };
  const style = Object.fromEntries(
    Object.entries(widths).map(([column, width]) => ["--artifact-" + column, width + "px"]),
  ) as CSSProperties;
  return { widths, resize, start, move, style };
};

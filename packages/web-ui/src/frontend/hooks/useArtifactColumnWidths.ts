import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";

import { readPreference, writePreference } from "../lib/preferences";

const libraryColumns = {
  name: { initial: 300, min: 140, max: 720 },
  type: { initial: 112, min: 80, max: 260 },
  date: { initial: 120, min: 96, max: 260 },
  size: { initial: 82, min: 66, max: 220 },
};

const panelColumns = {
  name: { ...libraryColumns.name, initial: 240, min: 96 },
  type: { ...libraryColumns.type, initial: 74, min: 68 },
  date: { ...libraryColumns.date, initial: 84, min: 80 },
  size: { ...libraryColumns.size, initial: 62, min: 56 },
};

type Column = keyof typeof libraryColumns;
type Widths = Record<Column, number>;
type SavedWidths = Partial<Widths> & { version?: number };
const clamp = ({ initial, min, max }: (typeof libraryColumns)[Column], value: unknown) => {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : initial;
};

export const useArtifactColumnWidths = (layout: "library" | "panel" = "library") => {
  const limits = layout === "panel" ? panelColumns : libraryColumns;
  const preference = layout === "panel" ? "sessionArtifactColumnWidths" : "artifactColumnWidths";
  const [widths, setWidths] = useState<Widths>(() => {
    const saved = readPreference<SavedWidths | null>(preference, null);
    // Earlier versions saved the default panel width even before the first resize.
    const oldDefault = layout === "panel" && !saved?.version && saved?.name === 116;
    return {
      name: clamp(limits.name, oldDefault ? undefined : saved?.name),
      type: clamp(limits.type, saved?.type),
      date: clamp(limits.date, saved?.date),
      size: clamp(limits.size, saved?.size),
    };
  });
  const drag = useRef<{ id: number; x: number; width: number }>(undefined);
  useEffect(() => {
    writePreference(preference, layout === "panel" ? { ...widths, version: 1 } : widths);
  }, [layout, preference, widths]);

  const resize = (column: Column, width: number) => {
    const next = clamp(limits[column], width);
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
  return { limits, widths, resize, start, move, style };
};

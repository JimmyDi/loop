import { useEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";

import { readPreference, writePreference } from "../lib/preferences";

type Limit = { initial: number; min: number; max: number };
const clamp = ({ initial, min, max }: Limit, value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : initial;

export const useColumnWidths = <Column extends string>(
  limits: Record<Column, Limit>,
  preference: string,
  prefix: string,
  options?: {
    version: number;
    restore: (
      saved: Partial<Record<Column, number>> & { version?: number },
    ) => Partial<Record<Column, number>>;
  },
) => {
  const columns = Object.keys(limits) as Column[];
  const [widths, setWidths] = useState(() => {
    const saved =
      readPreference<Partial<Record<Column, number>> & { version?: number }>(preference, {}) ?? {};
    const stored = options ? options.restore(saved) : saved;
    return Object.fromEntries(
      columns.map((column) => [column, clamp(limits[column], stored[column])]),
    ) as Record<Column, number>;
  });
  const version = options?.version;
  useEffect(() => {
    writePreference(preference, version === undefined ? widths : { ...widths, version });
  }, [preference, version, widths]);
  const drag = useRef<{ id: number; x: number; width: number }>(undefined);
  const handle = (column: Column) => {
    const { min, max } = limits[column];
    const width = widths[column];
    const resize = (value: number) => {
      const next = clamp(limits[column], value);
      setWidths((previous) =>
        previous[column] === next ? previous : { ...previous, [column]: next },
      );
    };
    return {
      role: "separator",
      tabIndex: 0,
      "aria-orientation": "vertical" as const,
      "aria-valuemin": min,
      "aria-valuemax": max,
      "aria-valuenow": width,
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        const actual = event.currentTarget.parentElement?.getBoundingClientRect().width || width;
        drag.current = { id: event.pointerId, x: event.clientX, width: actual };
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const current = drag.current;
        if (
          current?.id === event.pointerId &&
          event.currentTarget.hasPointerCapture(event.pointerId)
        )
          resize(current.width + event.clientX - current.x);
      },
      onLostPointerCapture: () => {
        drag.current = undefined;
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const next = { ArrowLeft: width - 10, ArrowRight: width + 10, Home: min, End: max };
        if (!Object.hasOwn(next, event.key)) return;
        event.preventDefault();
        resize(next[event.key as keyof typeof next]);
      },
    };
  };
  const style = Object.fromEntries(
    columns.map((column) => ["--" + prefix + "-" + column, widths[column] + "px"]),
  ) as CSSProperties;
  return { handle, style };
};

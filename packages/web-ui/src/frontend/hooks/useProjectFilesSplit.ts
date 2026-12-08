import { useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";

const previewMinimum = { pixels: 160, percent: 52 };
const treeMinimum = { pixels: 128, percent: 45 };
const collapseDistance = 12;
const keyboardStep = 16;

const cssMinimum = ({ pixels, percent }: typeof previewMinimum) =>
  "min(" + pixels + "px, " + percent + "%)";

const measureSplit = (separator: HTMLDivElement) => {
  const bounds = separator.parentElement?.getBoundingClientRect();
  if (!bounds?.width) return;
  const minPreview = Math.min(previewMinimum.pixels, (bounds.width * previewMinimum.percent) / 100);
  const minTree = Math.min(treeMinimum.pixels, (bounds.width * treeMinimum.percent) / 100);
  return { right: bounds.right, minTree, range: bounds.width - minPreview - minTree };
};

export const useProjectFilesSplit = (collapse: () => void) => {
  const [fraction, setFraction] = useState(0.42);
  const [resizing, setResizing] = useState(false);
  const drag = useRef<{ id: number; offset: number }>(undefined);
  const setWidth = (width: number, minTree: number, range: number) => {
    if (range > 0) setFraction(Math.max(0, Math.min(1, (width - minTree) / range)));
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = undefined;
    setResizing(false);
  };

  return {
    style: {
      "--files-preview-min": cssMinimum(previewMinimum),
      "--files-tree-min": cssMinimum(treeMinimum),
      "--files-split": fraction,
    } as CSSProperties,
    separator: {
      "aria-valuenow": Math.round(fraction * 100),
      "data-resizing": resizing,
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const split = measureSplit(event.currentTarget);
        if (!split) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          id: event.pointerId,
          offset: split.minTree + split.range * fraction - (split.right - event.clientX),
        };
        setResizing(true);
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        const current = drag.current;
        if (current?.id !== event.pointerId) return;
        const split = measureSplit(event.currentTarget);
        if (!split) return;
        const width = split.right - event.clientX + current.offset;
        setWidth(width, split.minTree, split.range);
        if (width < split.minTree - collapseDistance) {
          finish(event);
          event.currentTarget.releasePointerCapture(event.pointerId);
          collapse();
        }
      },
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: finish,
      onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
        if (drag.current || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
        event.preventDefault();
        const split = measureSplit(event.currentTarget);
        if (!split) return;
        const shrinking = event.key === "ArrowRight";
        if (shrinking && fraction === 0) {
          collapse();
          return;
        }
        const width = split.minTree + split.range * fraction;
        setWidth(width + (shrinking ? -keyboardStep : keyboardStep), split.minTree, split.range);
      },
    },
  };
};

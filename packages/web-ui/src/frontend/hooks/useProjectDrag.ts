import { type HTMLAttributes, type PointerEvent, useEffect, useRef, useState } from "react";

import type { Project } from "../../shared/protocol";
import { createProjectDragPreview } from "./project-drag-preview";
import { createProjectDragScroll, type DragPoint } from "./project-drag-scroll";

type ProjectDropSide = "before" | "after";

export type ProjectDrag = {
  dragged: boolean;
  side?: ProjectDropSide;
  heading: HTMLAttributes<HTMLDivElement>;
  toggle: HTMLAttributes<HTMLButtonElement>;
};

type Gesture = {
  id: string;
  pointerId: number;
  capture: Element;
  item: HTMLElement;
  x: number;
  y: number;
  preview?: HTMLElement;
  scroll?: ReturnType<typeof createProjectDragScroll>;
  started: boolean;
};

const dispose = (gesture?: Gesture) => {
  if (!gesture) return;
  gesture.scroll?.stop();
  gesture.preview?.remove();
  if (gesture.capture.hasPointerCapture(gesture.pointerId)) {
    gesture.capture.releasePointerCapture(gesture.pointerId);
  }
};

const dropTarget = (gesture: Gesture, point: DragPoint) => {
  const { clientX, clientY } = gesture.scroll?.hitPoint(point) ?? point;
  const target = gesture.item.ownerDocument
    .elementFromPoint(clientX, clientY)
    ?.closest<HTMLElement>(".project-item");
  if (!target || target === gesture.item || target.parentElement !== gesture.item.parentElement) {
    return undefined;
  }
  return target.dataset.projectId;
};

export const useProjectDrag = (
  projects: readonly Project[],
  move: (id: string, targetId: string) => void,
) => {
  const source = useRef<Gesture>(undefined);
  const suppressClick = useRef(false);
  const [dragged, setDragged] = useState<string>();
  const [target, setTarget] = useState<string>();

  const clear = () => {
    const gesture = source.current;
    source.current = undefined;
    dispose(gesture);
    setDragged(undefined);
    setTarget(undefined);
  };
  useEffect(() => {
    const gesture = source.current;
    if (
      gesture &&
      (projects.length < 2 || !projects.some((project) => project.id === gesture.id))
    ) {
      clear();
    }
  }, [projects]);

  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape" && source.current) clear();
    };
    const blur = () => {
      if (source.current) clear();
    };
    window.addEventListener("keydown", cancel);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", cancel);
      window.removeEventListener("blur", blur);
      dispose(source.current);
      source.current = undefined;
    };
  }, []);

  const draggedIndex = projects.findIndex((project) => project.id === dragged);

  const bind = (id: string, index: number): ProjectDrag | undefined => {
    if (projects.length < 2) return undefined;

    const activeGesture = (event: PointerEvent<HTMLDivElement>) => {
      const gesture = source.current;
      return gesture?.id === id && gesture.pointerId === event.pointerId ? gesture : undefined;
    };

    return {
      dragged: dragged === id,
      side:
        target === id && draggedIndex >= 0
          ? draggedIndex < index
            ? "after"
            : "before"
          : undefined,
      heading: {
        onDragStart: (event) => event.preventDefault(),
        onPointerDown: (event) => {
          suppressClick.current = false;
          if (
            event.button !== 0 ||
            !event.isPrimary ||
            event.pointerType === "touch" ||
            source.current
          )
            return;
          const capture = event.target as Element;
          if (!event.currentTarget.contains(capture)) return;
          const button = capture.closest("button");
          if (button && !button.classList.contains("project-toggle")) return;
          const item = event.currentTarget.closest<HTMLElement>(".project-item");
          if (!item) return;
          event.preventDefault();
          button?.focus({ preventScroll: true });
          capture.setPointerCapture(event.pointerId);
          source.current = {
            id,
            capture,
            item,
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            started: false,
          };
        },
        onPointerMove: (event) => {
          const gesture = activeGesture(event);
          if (!gesture) return;
          if (!gesture.started) {
            if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 5) return;
            gesture.started = true;
            gesture.preview = createProjectDragPreview(event.currentTarget);
            gesture.scroll = createProjectDragScroll(gesture.item, (point) => {
              setTarget(dropTarget(gesture, point));
            });
            suppressClick.current = true;
            setDragged(id);
          }
          event.preventDefault();
          if (gesture.preview) {
            gesture.preview.style.transform = `translate3d(${event.clientX - 10}px, ${event.clientY + 2}px, 0)`;
          }
          gesture.scroll?.update(event);
          setTarget(dropTarget(gesture, event));
        },
        onPointerUp: (event) => {
          const gesture = activeGesture(event);
          if (!gesture) return;
          const destination = gesture.started ? dropTarget(gesture, event) : undefined;
          clear();
          if (destination) move(id, destination);
        },
        onPointerCancel: (event) => {
          if (activeGesture(event)) clear();
        },
        onLostPointerCapture: (event) => {
          if (activeGesture(event)) clear();
        },
        onClickCapture: (event) => {
          if (!suppressClick.current || event.detail === 0) return;
          suppressClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        },
      },
      toggle: {
        "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown",
        onKeyDown: (event) => {
          const { key, altKey } = event;
          if (!altKey || (key !== "ArrowUp" && key !== "ArrowDown")) return;
          event.preventDefault();
          const up = key === "ArrowUp";
          const neighbor = projects[index + (up ? -1 : 1)];
          if (neighbor) move(id, neighbor.id);
        },
      },
    };
  };

  return bind;
};

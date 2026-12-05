import type { MouseEvent, PointerEvent } from "react";
import { useRef } from "react";

import type { BrowserControlCommand } from "../../../shared/browser-settings";
import type { BrowserFrame } from "./browser-control-preview";

type PointerInput =
  | Omit<Extract<BrowserControlCommand, { action: "pointer" }>, "token">
  | { action: "pointerCancel" };

type Drag = {
  id: number;
  token: string;
  sendingMove: boolean;
  nextMove?: { x: number; y: number };
};

const pointInFrame = (event: PointerEvent<HTMLButtonElement>, frame: BrowserFrame) => {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.max(
      0,
      Math.min(frame.width - 1, ((event.clientX - bounds.left) * frame.width) / bounds.width),
    ),
    y: Math.max(
      0,
      Math.min(frame.height - 1, ((event.clientY - bounds.top) * frame.height) / bounds.height),
    ),
  };
};

export const useBrowserPreviewPointer = (
  frame: BrowserFrame | undefined,
  token: string | undefined,
  send: (input: PointerInput) => Promise<void> | undefined,
) => {
  const drag = useRef<Drag>(undefined);
  const currentDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    return active && active.id === event.pointerId && active.token === token ? active : undefined;
  };
  const cancel = (event: PointerEvent<HTMLButtonElement>) => {
    if (!currentDrag(event)) return;
    drag.current = undefined;
    void send({ action: "pointerCancel" });
  };

  const flushMove = async (active: Drag) => {
    if (active.sendingMove) return;
    active.sendingMove = true;
    try {
      while (drag.current === active && active.nextMove) {
        const point = active.nextMove;
        active.nextMove = undefined;
        await send({ action: "pointer", phase: "move", ...point });
      }
    } finally {
      active.sendingMove = false;
    }
  };

  return {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (!frame || !token || event.button !== 0 || drag.current?.token === token) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, token, sendingMove: false };
      void send({ action: "pointer", phase: "down", ...pointInFrame(event, frame) });
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      const active = currentDrag(event);
      if (!frame || !active) return;
      active.nextMove = pointInFrame(event, frame);
      void flushMove(active);
    },
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
      if (!frame || event.button !== 0 || !currentDrag(event)) return;
      drag.current = undefined;
      void send({ action: "pointer", phase: "up", ...pointInFrame(event, frame) });
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      event.currentTarget.focus({ preventScroll: true });
    },
  };
};

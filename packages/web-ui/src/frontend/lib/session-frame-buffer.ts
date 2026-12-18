import type { Frame } from "../../shared/protocol";

/** Only streaming drafts wait for a paint; every lifecycle boundary drains them first. */
export const sessionFrameBuffer = (
  apply: (frames: readonly Frame[]) => boolean,
  rejected: () => void,
  schedule: (callback: () => void) => number,
  cancel: (handle: number) => void,
) => {
  let pending: Frame[] = [];
  let handle: number | undefined;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const cancelPending = () => {
    if (fallback !== undefined) clearTimeout(fallback);
    fallback = undefined;
    if (handle !== undefined) cancel(handle);
    handle = undefined;
  };
  const flush = () => {
    cancelPending();
    const frames = pending;
    pending = [];
    if (frames.length && !apply(frames)) rejected();
  };
  return {
    push: (frame: Frame) => {
      pending.push(frame);
      if (
        frame.type !== "loop.event" ||
        frame.event.type !== "message_update" ||
        pending.length >= 128
      )
        flush();
      else if (handle === undefined) {
        // Embedded viewers can delay paint callbacks even while SSE keeps flowing.
        fallback = setTimeout(flush, 100);
        handle = schedule(flush);
      }
    },
    flush,
    dispose: () => {
      cancelPending();
      pending = [];
    },
  };
};

export type DragPoint = { clientX: number; clientY: number };

const edgeSize = 32;
const topClearance = 12;
const maxSpeed = 600;

export const createProjectDragScroll = (
  item: HTMLElement,
  onScroll: (point: DragPoint) => void,
) => {
  const list = item.parentElement;
  const heading = list?.previousElementSibling;
  const scroll = list?.closest<HTMLElement>(".sidebar-scroll");
  const view = item.ownerDocument.defaultView;
  if (!list || !heading || !scroll || !view) return;

  let pointer: DragPoint | undefined;
  let frame: number | undefined;
  let lastTime: number | undefined;

  const edge = (point: DragPoint) => {
    const listBounds = list.getBoundingClientRect();
    const viewport = scroll.getBoundingClientRect();
    const bounds = heading.getBoundingClientRect();
    const top = Math.max(bounds.bottom, viewport.top);
    const bottom = Math.min(listBounds.bottom, viewport.bottom);
    if (
      point.clientX < listBounds.left ||
      point.clientX >= listBounds.right ||
      point.clientY < Math.max(bounds.top, viewport.top) ||
      point.clientY > bottom + edgeSize ||
      bottom <= top
    ) {
      return undefined;
    }

    const zone = Math.min(edgeSize, (bottom - top) / 2);
    if (point.clientY < top + zone) {
      const inset = Number.parseFloat(view.getComputedStyle(heading).top);
      // The sticky inset stays fixed as the heading returns to its natural position.
      const stickyBottom = Number.isFinite(inset) ? viewport.top + inset + bounds.height : top;
      const limit = Math.max(
        0,
        Math.ceil(scroll.scrollTop + listBounds.top - stickyBottom - topClearance),
      );
      return {
        hitY: Math.max(top, listBounds.top) + 4,
        distance: point.clientY - top,
        zone,
        direction: -1,
        limit,
      };
    }
    if (point.clientY > bottom - zone) {
      const limit = Math.min(
        scroll.scrollHeight - scroll.clientHeight,
        scroll.scrollTop + listBounds.bottom - viewport.bottom,
      );
      return { hitY: bottom - 4, distance: bottom - point.clientY, zone, direction: 1, limit };
    }
  };

  const hitPoint = (point: DragPoint): DragPoint => {
    const boundary = edge(point);
    if (!boundary) return point;
    if (
      (boundary.direction < 0 && point.clientY < boundary.hitY) ||
      (boundary.direction > 0 && boundary.distance <= 0)
    ) {
      return { clientX: point.clientX, clientY: boundary.hitY };
    }
    return point;
  };

  const canScroll = (boundary: ReturnType<typeof edge>) =>
    boundary !== undefined && (boundary.limit - scroll.scrollTop) * boundary.direction > 0;

  const stop = () => {
    if (frame !== undefined) view.cancelAnimationFrame(frame);
    frame = undefined;
    lastTime = undefined;
  };

  const tick = (time: number) => {
    frame = undefined;
    if (!pointer) return;
    const boundary = edge(pointer);
    onScroll(pointer);
    if (!boundary || !canScroll(boundary)) {
      lastTime = undefined;
      return;
    }

    const elapsed = Math.min(32, time - (lastTime ?? time - 16));
    const intensity = Math.min(1, 1 - boundary.distance / boundary.zone);
    const step = Math.max(1, Math.ceil((maxSpeed * elapsed * intensity) / 1000));
    const previous = scroll.scrollTop;
    const distance = Math.min(step, Math.abs(boundary.limit - previous));
    scroll.scrollTop = previous + distance * boundary.direction;
    if (scroll.scrollTop === previous) {
      lastTime = undefined;
      return;
    }
    lastTime = time;
    frame = view.requestAnimationFrame(tick);
  };

  const update = (point: DragPoint) => {
    pointer = { clientX: point.clientX, clientY: point.clientY };
    if (!canScroll(edge(pointer))) {
      stop();
    } else if (frame === undefined) {
      frame = view.requestAnimationFrame(tick);
    }
  };

  return { hitPoint, update, stop };
};

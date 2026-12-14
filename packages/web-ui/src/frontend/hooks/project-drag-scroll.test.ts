import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import { createProjectDragScroll } from "./project-drag-scroll";

test.each([
  { name: "top", pointerY: 68, hitY: 76, direction: -1, start: 51, limit: 48 },
  { name: "bottom", pointerY: 301, hitY: 296, direction: 1, start: 397, limit: 400 },
])("scrolls at the $name edge and stops on departure or at the limit", async (edge) => {
  const window = new Window();
  const document = window.document as unknown as Document;
  document.body.innerHTML =
    '<div class="sidebar-scroll"><div class="sidebar-heading"></div><div class="sidebar-projects"><section class="project-item"></section></div></div>';
  const scroller = document.querySelector<HTMLElement>(".sidebar-scroll")!;
  const heading = document.querySelector<HTMLElement>(".sidebar-heading")!;
  const list = document.querySelector<HTMLElement>(".sidebar-projects")!;
  const item = document.querySelector<HTMLElement>(".project-item")!;
  vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new window.DOMRect(0, 0, 200, 300));
  heading.style.top = "40px";
  vi.spyOn(heading, "getBoundingClientRect").mockImplementation(
    () => new window.DOMRect(0, Math.max(40, 98 - scroller.scrollTop), 200, 32),
  );
  // Other sidebar sections put the start of Projects 60px below the scroll origin.
  vi.spyOn(list, "getBoundingClientRect").mockImplementation(
    () => new window.DOMRect(0, 132 - scroller.scrollTop, 190, 568),
  );
  vi.spyOn(scroller, "scrollHeight", "get").mockReturnValue(700);
  vi.spyOn(scroller, "clientHeight", "get").mockReturnValue(300);
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  const view = document.defaultView!;
  vi.spyOn(view, "requestAnimationFrame").mockImplementation((callback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.spyOn(view, "cancelAnimationFrame").mockImplementation((id) => void frames.delete(id));
  const nextFrame = (time: number) => {
    const [frame] = frames;
    expect(frame).toBeDefined();
    frames.delete(frame![0]);
    frame![1](time);
  };
  const positions: number[] = [];
  const scroll = createProjectDragScroll(item, () => positions.push(scroller.scrollTop))!;
  try {
    scroller.scrollTop = 100;
    const point = { clientX: 30, clientY: edge.pointerY };
    scroll.update(point);
    expect(scroll.hitPoint(point)).toEqual({ clientX: 30, clientY: edge.hitY });
    nextFrame(16);
    nextFrame(32);
    expect((scroller.scrollTop - positions[1]!) * edge.direction).toBeGreaterThan(0);
    expect((positions[1]! - positions[0]!) * edge.direction).toBeGreaterThan(0);
    scroll.update({ clientX: 30, clientY: 150 });
    expect(frames.size).toBe(0);

    scroller.scrollTop = edge.start;
    scroll.update(point);
    nextFrame(48);
    nextFrame(64);
    expect(positions.at(-1)).toBe(edge.limit);
    expect(scroll.hitPoint(point).clientY).toBe(edge.name === "top" ? 88 : edge.hitY);
    scroll.update(point);
    expect(frames.size).toBe(0);

    scroller.scrollTop = 100;
    scroll.update(point);
    scroll.stop();
    expect(frames.size).toBe(0);
  } finally {
    await window.happyDOM.close();
  }
});

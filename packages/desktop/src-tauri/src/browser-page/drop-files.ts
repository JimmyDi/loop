import type { PageRequest, ResolvedControl } from "./types";
import { visible, blocked, describe } from "./controls";
import { transferFiles } from "./file-input";
import { failure, success } from "./page-state";

export const dropFiles = (
  { address, files }: PageRequest,
  { el, info, interaction, consume }: ResolvedControl,
) => {
  if (interaction !== "dropzone" || !Array.isArray(files) || files.length < 1 || files.length > 8)
    return failure("Find a visible drop region by its label before dropping files");
  const realm = el.ownerDocument.defaultView as typeof globalThis;
  const ownerAddress = realm.location.href;
  const doc = el.ownerDocument;
  const visibleBounds = () => {
    const bounds = el.getBoundingClientRect();
    return {
      left: Math.max(bounds.left, 0),
      top: Math.max(bounds.top, 0),
      right: Math.min(bounds.right, doc.documentElement.clientWidth),
      bottom: Math.min(bounds.bottom, doc.documentElement.clientHeight),
    };
  };
  const outsideViewport = ({ left, top, right, bottom }: ReturnType<typeof visibleBounds>) =>
    left >= right || top >= bottom;
  const hitAt = (x: number, y: number) => {
    const hit = doc.elementFromPoint(x, y);
    if (!hit?.isConnected || blocked(hit)) return;
    if (el.contains(hit)) return hit;
    // A visual label can opt out of hit testing and let its own container receive drops.
    let receiver: Element | null = el;
    while (receiver && getComputedStyle(receiver).pointerEvents === "none") {
      receiver = receiver.parentElement;
    }
    if (hit === receiver && hit !== doc.body && hit !== doc.documentElement) return hit;
  };
  const findDropPoint = ({ left, top, right, bottom }: ReturnType<typeof visibleBounds>) => {
    if (outsideViewport({ left, top, right, bottom })) return;
    // Prefer the center of the visible portion, then sample around a partial obstruction.
    for (const y of [0.5, 0.25, 0.75]) {
      for (const x of [0.5, 0.25, 0.75]) {
        const clientX = left + (right - left) * x;
        const clientY = top + (bottom - top) * y;
        if (hitAt(clientX, clientY)) return { clientX, clientY };
      }
    }
  };
  let bounds = visibleBounds();
  if (outsideViewport(bounds)) {
    consume();
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    if (
      !el.isConnected ||
      el.ownerDocument !== doc ||
      location.href !== address ||
      realm.location.href !== ownerAddress ||
      !visible(el) ||
      blocked(el) ||
      JSON.stringify({ ...describe(el), role: "dropzone", interaction }) !== JSON.stringify(info)
    )
      return failure("Drop region changed while scrolling. Find it again before dropping files.");
    bounds = visibleBounds();
  }
  const point = findDropPoint(bounds);
  if (!point) {
    return failure(
      outsideViewport(bounds)
        ? "Drop region is still outside the viewport after scrolling. Widen the browser panel or use a file input."
        : "Drop region has no unobstructed hit target in its visible area. Check for overlays before retrying.",
    );
  }
  const dataTransfer = transferFiles(realm, files);
  const options = {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...point,
    dataTransfer,
  };
  consume();
  for (const type of ["dragenter", "dragover", "drop"]) {
    const hit = hitAt(point.clientX, point.clientY);
    if (
      !el.isConnected ||
      !hit ||
      location.href !== address ||
      realm.location.href !== ownerAddress
    )
      return failure("Drop region changed during the operation. Check the page before retrying.");
    hit.dispatchEvent(new realm.DragEvent(type, options));
  }
  return success({ status: "dispatched", names: files.map(({ name }) => name) });
};

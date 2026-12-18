import { submissionStatus } from "./submission-check";
import type { PageRequest, ResolvedControl } from "./types";
import { pageDocument } from "./page-state";
import { visible, blocked, pointerControl } from "./controls";
import { failure, success, snapshotKey, baselineKey } from "./page-state";

export const screenshotPoint = (request: PageRequest) => {
  const visualPoint = request.point;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const { x: relativeX = NaN, y: relativeY = NaN } = visualPoint ?? {};
  if (!(relativeX >= 0 && relativeX < 1 && relativeY >= 0 && relativeY < 1))
    return failure("Invalid browser screenshot coordinates");
  const x = width * relativeX;
  const y = height * relativeY;
  let hit = document.elementFromPoint(x, y);
  for (let depth = 0; hit?.shadowRoot && depth < 8; depth++) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  if (!hit || blocked(hit) || hit.matches('iframe, frame, input[type="file"]'))
    return failure("The screenshot point does not target an available page control");
  if (
    request.expected?.submissionCheck &&
    submissionStatus(request.expected.submissionCheck, hit) !== "ready"
  )
    return failure("Submission changed before dispatch");
  const anchor = hit.closest<HTMLAnchorElement>("a[href]");
  if (anchor && !["http:", "https:"].includes(new URL(anchor.href, location.href).protocol))
    return failure("Unsupported link destination");
  delete pageDocument()[snapshotKey];
  delete pageDocument()[baselineKey];
  return success({ x, y, width, height });
};

export const hoverControl = (
  { address }: PageRequest,
  { el, owner, interaction, info, matchesSelector, readControl, consume }: ResolvedControl,
) => {
  if (owner !== document) return failure("Hover requires a target in the top-level page");
  const width = window.innerWidth;
  const height = window.innerHeight;
  const hoverPoint = () => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const x0 = Math.max(0, left);
    const x1 = Math.min(width, right);
    const y0 = Math.max(0, top);
    const y1 = Math.min(height, bottom);
    if (x0 >= x1 || y0 >= y1) return;
    const x = (x0 + x1) / 2;
    const y = (y0 + y1) / 2;
    const hit = owner.elementFromPoint(x, y);
    if (hit && el.contains(hit)) return { x, y, width, height };
  };
  let point = hoverPoint();
  if (!point) {
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    if (
      location.href !== address ||
      !el.isConnected ||
      el.ownerDocument !== owner ||
      !visible(el) ||
      blocked(el) ||
      !matchesSelector() ||
      (interaction === "pointer" && !pointerControl(el)) ||
      JSON.stringify(readControl()) !== JSON.stringify(info)
    )
      return failure("Control changed while scrolling. Find it again before hovering.");
    point = hoverPoint();
  }
  if (!point)
    return failure("Control is covered or outside the viewport. Find it again before hovering.");
  consume();
  return success(point);
};

export const checkInteraction = (
  { address }: PageRequest,
  { el, owner, interaction, info, matchesSelector, readControl }: ResolvedControl,
) => {
  if (typeof owner.elementFromPoint !== "function") return;
  const ownerAddress = owner.URL;
  const exposed = () => {
    const rect = el.getBoundingClientRect();
    const hit = owner.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return !!hit && el.contains(hit);
  };
  if (exposed()) return;
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  if (
    location.href !== address ||
    owner.URL !== ownerAddress ||
    el.ownerDocument !== owner ||
    !el.isConnected ||
    !visible(el) ||
    blocked(el) ||
    !matchesSelector() ||
    (interaction === "pointer" && !pointerControl(el)) ||
    JSON.stringify(readControl()) !== JSON.stringify(info)
  )
    return failure("Control changed while scrolling. Take a new snapshot.");
  if (!exposed())
    return failure("Control is covered or outside the viewport. Take a new snapshot.");
};

export const clickControl = ({ el, info, consume }: ResolvedControl) => {
  if (info.destination && !["http:", "https:"].includes(new URL(info.destination).protocol))
    return failure("Unsupported link destination");
  consume();
  (el as HTMLElement).click();
  return success({ performed: "click" });
};

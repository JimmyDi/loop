import type { ControlInfo, ControlMatch, PageRequest } from "./types";
import {
  clean,
  visible,
  controlSelector,
  isFileInput,
  selectorControl,
  blocked,
  describe,
  pointerControl,
} from "./controls";

const fileInputs = (root: Document | ShadowRoot) => {
  const inputs: Element[] = [];
  const roots = [root];
  for (const scope of roots) {
    for (const input of scope.querySelectorAll('input[type="file"]')) inputs.push(input);
    for (const element of scope.querySelectorAll("*")) {
      if (roots.length >= 32) break;
      if (element.shadowRoot && visible(element)) roots.push(element.shadowRoot);
    }
  }
  return inputs;
};
const findDropLabels = (doc: Document, text?: string) => {
  const matches = new Set<Element>();
  if (!text || !doc.createTreeWalker) return matches;
  const walker = doc.createTreeWalker(doc.body, 4);
  for (let count = 0, node; count < 10_000 && (node = walker.nextNode()); count++) {
    const el = node.parentElement;
    if (
      el &&
      !el.closest("script, style, template") &&
      clean(node.textContent).toLowerCase().includes(text) &&
      visible(el)
    )
      matches.add(el);
    if (matches.size >= 60) break;
  }
  return matches;
};
const discoverTextControls = (doc: Document, text?: string) => {
  const controls = new Set<Element>();
  if (!text || !doc.createTreeWalker) return controls;
  const walker = doc.createTreeWalker(doc.body, 4);
  const query = text.toLowerCase();
  for (let count = 0, node; count < 10_000 && (node = walker.nextNode()); count++) {
    const label = clean(node.textContent).toLowerCase();
    if (!label || !label.includes(query)) continue;
    const leaf = node.parentElement;
    if (
      !leaf ||
      !visible(leaf) ||
      leaf.closest(controlSelector + ", script, style, [hidden], [inert]")
    )
      continue;
    for (let el: HTMLElement | null = leaf; el && el !== doc.body; el = el.parentElement) {
      if (pointerControl(el)) {
        if (clean(el.innerText).toLowerCase() === label && visible(el)) controls.add(el);
        break;
      }
    }
    if (controls.size >= 60) break;
  }
  return controls;
};
export const discoverControls = ({
  operation,
  locator,
}: Pick<PageRequest, "operation" | "locator">) => {
  const frames: { doc: Document; chain: HTMLIFrameElement[] }[] = [{ doc: document, chain: [] }];
  const matches: ControlMatch[] = [];
  const role = locator?.role?.toLowerCase();
  const text = locator?.text?.toLowerCase();
  const selector = operation === "find" ? locator?.selector : undefined;
  const collect = (
    candidates: Iterable<Element>,
    chain: HTMLIFrameElement[],
    interaction?: ControlInfo["interaction"],
  ) => {
    for (const el of candidates) {
      if (matches.length >= 60) break;
      if (selector && !selectorControl(el)) continue;
      if (blocked(el) || (!visible(el) && !(isFileInput(el) && role === "file"))) continue;
      const info =
        interaction === "dropzone" ? { ...describe(el), role: "dropzone" } : describe(el);
      if (role && info.role !== role) continue;
      if (
        text &&
        !info.name.toLowerCase().includes(text) &&
        !info.hint?.toLowerCase().includes(text)
      )
        continue;
      matches.push({
        el,
        info: { ...info, ...(interaction && { interaction }), ...(selector && { selector }) },
        chain,
      });
    }
  };
  if (selector !== undefined) {
    if (typeof selector !== "string" || !selector.trim() || selector.length > 256 || role || text)
      return { error: "Provide a CSS selector on its own" };
    let candidates: NodeListOf<Element>;
    try {
      candidates = document.body.querySelectorAll(selector);
    } catch {
      return { error: "Invalid CSS selector" };
    }
    collect(candidates, []);
  }
  for (const { doc, chain } of selector ? [] : frames) {
    if (matches.length >= 60) break;
    if (chain.length < 4) {
      for (const frame of doc.querySelectorAll("iframe")) {
        if (frames.length >= 24) break;
        if (visible(frame) && frame.contentDocument?.body && frame.ownerDocument === doc)
          frames.push({ doc: frame.contentDocument, chain: [...chain, frame] });
      }
    }
    if (role === "file") {
      collect(fileInputs(doc), chain);
      continue;
    }
    if (role === "dropzone") {
      collect(findDropLabels(doc, text), chain, "dropzone");
      continue;
    }
    const priority = [];
    const ordinary = [];
    for (const el of doc.querySelectorAll(controlSelector)) {
      if (
        el.closest?.('header, nav, [role="banner"], [role="navigation"], [role="dialog"]') ||
        (el as HTMLElement).isContentEditable ||
        el.matches('input:not([type="hidden"]), textarea')
      ) {
        priority.push(el);
      } else {
        ordinary.push(el);
      }
    }
    collect(priority, chain);
    collect(ordinary, chain);
  }
  if (!matches.length && text && role !== "file" && role !== "dropzone") {
    for (const { doc, chain } of frames) {
      if (matches.length >= 60) break;
      collect(discoverTextControls(doc, text), chain, "pointer");
    }
  }
  return { matches };
};

import type { PageRequest, ResolvedControl } from "./types";
import { describe, editableHost, visible, blocked } from "./controls";
import { success, failure } from "./page-state";

// Recover a collapsed caret at the boundary of a non-editable region in the same editor.
export const prepareInsertion = (editor: Element) => {
  if (!editableHost(editor)) return true;
  const selection = editor.ownerDocument.getSelection();
  if (!selection?.rangeCount) return false;
  const elementAt = (node: Node | null) =>
    node?.nodeType === 1 ? (node as Element) : node?.parentElement;
  const anchor = elementAt(selection.anchorNode);
  const focus = elementAt(selection.focusNode);
  if (!anchor || !focus || !editor.contains(anchor) || !editor.contains(focus)) return false;
  const blockedBoundary = (element: Element) => {
    let boundary;
    for (
      let current: Element | null = element;
      current && current !== editor;
      current = current.parentElement
    ) {
      if (!(current as HTMLElement).isContentEditable) boundary = current;
    }
    return boundary;
  };
  const boundary = blockedBoundary(anchor);
  if (!boundary && !blockedBoundary(focus)) return true;
  if (!selection.isCollapsed || !boundary) return false;
  const parent = boundary.parentElement!;
  const offset = Array.prototype.indexOf.call(parent.childNodes, boundary);
  if (offset < 0) return false;
  selection.collapse(parent, offset + 1);
  return selection.anchorNode === parent && selection.anchorOffset === offset + 1;
};
export const positionCaret = (element: Element, caret: PageRequest["caret"]) => {
  const editor = element as HTMLInputElement;
  if (caret == null) return true;
  if (!describe(editor).fillable || !["start", "end"].includes(caret)) return false;
  if (editableHost(editor)) {
    const selection = editor.ownerDocument.getSelection();
    if (!selection) return false;
    const offset = caret === "end" ? editor.childNodes.length : 0;
    selection.collapse(editor, offset);
    return selection.anchorNode === editor && selection.anchorOffset === offset;
  }
  if (typeof editor.selectionStart !== "number") return false;
  const offset = caret === "end" ? editor.value.length : 0;
  editor.setSelectionRange(offset, offset);
  return editor.selectionStart === offset && editor.selectionEnd === offset;
};
export const editControl = (
  { operation, value, address, caret }: PageRequest,
  { el: element, info, matchesSelector, readControl, consume }: ResolvedControl,
) => {
  const el = element as HTMLElement;
  if (operation === "fill") {
    if (!info.fillable || typeof value !== "string" || value.length > 2000)
      return failure("This control cannot be filled");
    if (editableHost(el)) {
      const doc = el.ownerDocument;
      el.focus();
      if (
        !el.isConnected ||
        doc.activeElement !== el ||
        !editableHost(el) ||
        !visible(el) ||
        !matchesSelector() ||
        JSON.stringify(readControl()) !== JSON.stringify(info)
      )
        return failure("Editor changed while focusing. Take a new snapshot.");
      const selection = doc.getSelection();
      if (!selection) return failure("Unable to select text in this editor");
      selection.selectAllChildren(el);
      consume();
      // Use the WebView editing path so the editor receives its native input event and undo entry.
      if (
        !doc.execCommand(value ? "insertText" : "delete", false, value) &&
        (value || el.textContent)
      )
        return failure("The editor did not accept the text. Take a new snapshot.");
      return success({ performed: "fill" });
    }
    const realm = (el.ownerDocument?.defaultView ?? globalThis) as typeof globalThis;
    const prototype =
      el instanceof realm.HTMLTextAreaElement
        ? realm.HTMLTextAreaElement.prototype
        : realm.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new realm.Event("input", { bubbles: true }));
    el.dispatchEvent(new realm.Event("change", { bubbles: true }));
    consume();
    if (!el.isConnected || (el as HTMLInputElement).value !== value)
      return failure("Field did not retain the requested value. Check the page before continuing.");
    return success({ performed: "fill" });
  }
  if (!info.fillable || typeof value !== "string" || !value || value.length > 2000)
    return failure("This control cannot receive text");
  const doc = el.ownerDocument;
  const ownerAddress = doc.URL;
  consume();
  el.focus();
  if (
    location.href !== address ||
    doc.URL !== ownerAddress ||
    !el.isConnected ||
    doc.activeElement !== el ||
    !visible(el) ||
    blocked(el) ||
    !matchesSelector() ||
    JSON.stringify(readControl()) !== JSON.stringify(info)
  )
    return failure("Text control changed while focusing. Take a new snapshot.");
  // Let the WebView edit the control so input listeners see the actual edit.
  if (!positionCaret(el, caret) || !prepareInsertion(el))
    return failure("No editable caret in this control. Find it again before typing.");
  if (!doc.execCommand("insertText", false, value))
    return failure("The browser could not insert text. Take a new snapshot.");
  return success({ performed: "typeText" });
};

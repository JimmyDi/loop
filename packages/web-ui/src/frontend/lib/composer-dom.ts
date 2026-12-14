export const shouldSubmit = (key: string, shift: boolean, composing: boolean): boolean =>
  key === "Enter" && !shift && !composing;

export const readComposer = (element: HTMLElement): string =>
  element.innerText.replace(/\r\n/g, "\n").replace(/\u00a0/g, " ");

// AppKit arrow-key codes can reach WebKit's editing surface as private-use text.
const arrowKeyText = /[\uF700-\uF703]/g;

export const isArrowKeyText = (text: string): boolean => /^[\uF700-\uF703]+$/.test(text);

export const getComposerCaret = (element: HTMLElement) => {
  const selection = element.ownerDocument.getSelection();
  const node = selection?.anchorNode;
  if (!selection?.isCollapsed || !node || !element.contains(node)) return;

  const offset = selection.anchorOffset;
  const length = node.nodeType === 3 ? (node as Text).length : node.childNodes.length;
  // A draft update can shorten the editing host before WebKit updates its selection.
  if (!Number.isInteger(offset) || offset < 0 || offset > length) return;
  return { node, offset };
};

export const atComposerEdge = (element: HTMLElement, edge: "start" | "end"): boolean => {
  const caret = getComposerCaret(element);
  if (!caret) return false;
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(element);
  if (edge === "start") range.setEnd(caret.node, caret.offset);
  else range.setStart(caret.node, caret.offset);
  return !range.toString() && !range.cloneContents().querySelector("br, div, p");
};

export const focusComposerEdge = (element: HTMLElement, edge: "start" | "end"): void => {
  element.focus({ preventScroll: true });
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(element);
  range.collapse(edge === "start");
  const selection = element.ownerDocument.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
};

export const moveComposerCaret = (element: HTMLElement, direction: "left" | "right"): boolean => {
  const selection = element.ownerDocument.getSelection();
  if (
    !selection?.rangeCount ||
    typeof selection.modify !== "function" ||
    !element.contains(selection.getRangeAt(0).commonAncestorContainer)
  ) {
    return false;
  }

  if (selection.isCollapsed) selection.modify("move", direction, "character");
  else if (direction === "left") selection.collapseToStart();
  else selection.collapseToEnd();
  return true;
};

export const removeArrowKeyText = (element: HTMLElement): boolean => {
  const textNodes = element.ownerDocument.createTreeWalker(element, 4 /* SHOW_TEXT */);
  let removed = false;
  for (
    let node = textNodes.nextNode() as Text | null;
    node;
    node = textNodes.nextNode() as Text | null
  ) {
    const matches = Array.from(node.data.matchAll(arrowKeyText));
    // Deleting within each node keeps live selection offsets and line breaks intact.
    for (const match of matches.reverse()) {
      node.deleteData(match.index, 1);
      removed = true;
    }
  }
  return removed;
};

export const insertPlainText = (element: HTMLElement, text: string): void => {
  const selection = element.ownerDocument.getSelection();

  if (!selection?.rangeCount) return;

  const range = selection.getRangeAt(0);

  if (!element.contains(range.commonAncestorContainer)) return;

  range.deleteContents();

  const node = element.ownerDocument.createTextNode(text);

  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
};

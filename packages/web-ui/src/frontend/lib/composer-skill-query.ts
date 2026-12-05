import { readComposer } from "./composer-dom";

const boundary = /^(?:BR|DIV|P)$/;

// The editor uses text nodes and block elements for new lines. Keep line breaks when
// matching the query, while using text-node offsets to build the replacement range.
const queryText = (node: Node): string => {
  if (node.nodeType === 3) return node.textContent ?? "";
  const text = Array.from(node.childNodes, queryText).join("");
  return boundary.test(node.nodeName) ? "\n" + text + "\n" : text;
};

export const findComposerSkillQuery = (editor: HTMLElement) => {
  const selection = editor.ownerDocument.getSelection();
  const caret = selection?.anchorNode;
  if (!selection?.isCollapsed || !caret || !editor.contains(caret)) return;

  let line = caret.nodeType === 1 ? (caret as Element) : caret.parentElement;
  while (line && line !== editor && !boundary.test(line.nodeName)) line = line.parentElement;
  if (!line) return;
  const before = editor.ownerDocument.createRange();
  before.selectNodeContents(line);
  const after = before.cloneRange();
  before.setEnd(caret, selection.anchorOffset);
  after.setStart(caret, selection.anchorOffset);
  const match = queryText(before.cloneContents()).match(/(?:^|\s)\$([a-z0-9-]*)$/i);
  if (!match) return;

  const query = match[1]!;
  const start = before.toString().length - query.length - 1;
  const end =
    before.toString().length +
    (queryText(after.cloneContents()).match(/^[a-z0-9-]+/i)?.[0].length ?? 0);
  const walker = editor.ownerDocument.createTreeWalker(line, 4 /* SHOW_TEXT */);
  const range = editor.ownerDocument.createRange();
  let offset = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const next = offset + node.length;
    if (start >= offset && start < next) range.setStart(node, start - offset);
    if (end > offset && end <= next) {
      range.setEnd(node, end - offset);
      const prefix = editor.ownerDocument.createRange();
      prefix.selectNodeContents(editor);
      prefix.setEnd(range.startContainer, range.startOffset);
      const localText = readComposer(editor);
      const precedingCharacters = prefix.toString().replace(/\r?\n/g, "").length;
      let cursor = 0;
      let remaining = precedingCharacters;
      while (cursor < localText.length && (remaining > 0 || localText[cursor] === "\n")) {
        if (localText[cursor] !== "\n") remaining--;
        cursor++;
      }
      const queryLength = end - start;
      if (localText.slice(cursor, cursor + queryLength) !== range.toString()) return;
      return {
        editor,
        query,
        range,
        start,
        end,
        draftStart: Number(editor.dataset.draftOffset ?? 0) + cursor,
        draftEnd: Number(editor.dataset.draftOffset ?? 0) + cursor + queryLength,
      };
    }
    offset = next;
  }
};

import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import { atComposerEdge, shouldSubmit } from "./composer-dom";
import { findComposerSkillQuery } from "./composer-skill-query";

test("Enter submits except during composition or with Shift", () => {
  expect(shouldSubmit("Enter", false, false)).toBe(true);
  expect(shouldSubmit("Enter", true, false)).toBe(false);
  expect(shouldSubmit("Enter", false, true)).toBe(false);
  expect(shouldSubmit("a", false, false)).toBe(false);
});

test("ignores stale caret offsets after a composer text node shrinks", async () => {
  const window = new Window();
  try {
    const editor = window.document.createElement("span") as unknown as HTMLElement;
    editor.textContent = "$quiz";
    editor.ownerDocument.body.append(editor);
    const node = editor.firstChild!;
    const range = editor.ownerDocument.createRange();
    const selection = editor.ownerDocument.getSelection()!;
    selection.collapse(node, 5);
    expect(findComposerSkillQuery(editor)?.query).toBe("quiz");
    expect(atComposerEdge(editor, "end")).toBe(true);

    node.textContent = "$q";
    const anchorOffset = vi.spyOn(selection, "anchorOffset", "get").mockReturnValue(5);
    expect(() => range.setEnd(node, selection.anchorOffset)).toThrow();
    expect(findComposerSkillQuery(editor)).toBeUndefined();
    expect(atComposerEdge(editor, "end")).toBe(false);

    anchorOffset.mockReturnValue(2);
    expect(findComposerSkillQuery(editor)?.query).toBe("q");
    expect(atComposerEdge(editor, "end")).toBe(true);
  } finally {
    await window.happyDOM.close();
  }
});

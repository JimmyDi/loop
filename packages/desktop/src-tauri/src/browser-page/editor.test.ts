import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

import { buildBrowserPageSource } from "../../../scripts/browser-page-build";

const source = await buildBrowserPageSource("operation");

test.each([{ role: "textbox" }, { selector: ".editor" }])(
  "fills a contenteditable found by %j",
  (locator) => {
    const location = new URL("https://example.com/");
    const selectAllChildren = vi.fn();
    const execCommand = vi.fn(() => true);
    const token = { nodeType: 1, isContentEditable: false };
    const selection = {
      rangeCount: 1,
      isCollapsed: true,
      anchorNode: token,
      focusNode: token,
      anchorOffset: 0,
      selectAllChildren,
      collapse: vi.fn((node: typeof token, offset: number) => {
        selection.anchorNode = node;
        selection.focusNode = node;
        selection.anchorOffset = offset;
        selection.rangeCount = 1;
        selection.isCollapsed = true;
      }),
    };
    const editor = {
      nodeType: 1,
      childNodes: [token, { nodeType: 3 }],
      contains: (element: unknown): boolean => element === editor || element === token,
      tagName: "DIV",
      isContentEditable: true,
      isConnected: true,
      getAttribute: (name: string) => (name === "data-placeholder" ? "Write here" : null),
      getBoundingClientRect: () => ({ width: 100, height: 100 }),
      matches: (selector: string) => selector === ".editor",
      closest: () => null,
      click: vi.fn(),
      focus: () => {
        document.activeElement = editor;
      },
      get ownerDocument() {
        return document;
      },
    };
    const document = {
      body: {
        innerText: "",
        contains: (target: unknown) => target === editor,
        querySelectorAll: () => [editor],
      },
      activeElement: null as object | null,
      querySelectorAll: (selector: string) => (selector === "iframe" ? [] : [editor, apply]),
      getSelection: () => selection,
      execCommand,
    };
    const apply = {
      ...editor,
      tagName: "BUTTON",
      isContentEditable: false,
      innerText: "Apply",
      getAttribute: () => null,
      click: vi.fn(),
    };
    const context = {
      crypto,
      location,
      document,
      getComputedStyle: () => ({ visibility: "visible" }),
      HTMLAnchorElement: class {},
      HTMLInputElement: class {},
      HTMLTextAreaElement: class {},
    };
    const run = (args: object) =>
      runInNewContext(
        "(" +
          source +
          ")(" +
          JSON.stringify({ address: location.href, origin: location.origin, ...args }) +
          ")",
        context,
      );
    const controls = run({ operation: "find", locator }).value.controls;
    expect(controls).toEqual([
      {
        ref: expect.any(String),
        role: "textbox",
        name: "Write here",
        fillable: true,
        ...("selector" in locator && locator),
      },
    ]);
    const reference = controls[0].ref;
    const findApply = () =>
      run({ operation: "find", locator: { text: "Apply" } }).value.controls[0].ref;
    const oldApply = findApply();
    const expected = run({ operation: "describe", reference }).value;
    const value = ["First line", "<second line>"].join(String.fromCharCode(10));
    expect(run({ operation: "fill", reference, expected, value }).value).toEqual({
      performed: "fill",
    });
    expect(selectAllChildren).toHaveBeenCalledExactlyOnceWith(editor);
    expect(execCommand).toHaveBeenCalledExactlyOnceWith("insertText", false, value);
    expect(run({ operation: "fill", reference, expected, value }).error).toMatch(/changed/i);
    expect(run({ operation: "describe", reference: oldApply }).error).toMatch(/changed/i);
    const freshApply = findApply();
    const applyDetails = run({ operation: "describe", reference: freshApply }).value;
    expect(
      run({ operation: "click", reference: freshApply, expected: applyDetails }).value,
    ).toEqual({
      performed: "click",
    });
    expect(apply.click).toHaveBeenCalledOnce();

    Object.assign(token, { parentElement: editor });
    const typeAtCaret = (caret?: "start" | "end") => {
      const [{ ref: reference }] = run({ operation: "find", locator: { role: "textbox" } }).value
        .controls;
      const expected = run({ operation: "describe", reference }).value;
      return run({ operation: "typeText", reference, expected, caret, value: "sample text" });
    };
    selection.rangeCount = 0;
    expect(typeAtCaret().error).toMatch(/no editable caret/i);
    selection.rangeCount = 1;
    selection.isCollapsed = false;
    expect(typeAtCaret().error).toMatch(/no editable caret/i);
    expect(execCommand).toHaveBeenCalledTimes(1);
    selection.isCollapsed = true;
    expect(typeAtCaret().value).toEqual({ performed: "typeText" });
    expect(selection.collapse).toHaveBeenCalledExactlyOnceWith(editor, 1);
    expect(execCommand).toHaveBeenLastCalledWith("insertText", false, "sample text");
    expect(typeAtCaret().value).toEqual({ performed: "typeText" });
    expect(selection.collapse).toHaveBeenCalledTimes(1);
    selection.rangeCount = 0;
    expect(typeAtCaret("end").value).toEqual({ performed: "typeText" });
    expect(selection.collapse).toHaveBeenLastCalledWith(editor, 2);
    expect(typeAtCaret("start").value).toEqual({ performed: "typeText" });
    expect(selection.collapse).toHaveBeenLastCalledWith(editor, 0);
  },
);

test("types multiline text through the browser editing path and rejects a redirected focus", () => {
  const location = new URL("https://example.com/");
  const execCommand = vi.fn(() => true);
  let redirectsFocus = false;
  class TextArea {
    tagName = "TEXTAREA";
    isConnected = true;
    value = "";
    ownerDocument = document;
    getAttribute = () => null;
    getBoundingClientRect = () => ({ width: 1, height: 1 });
    matches = () => false;
    focus = () => {
      document.activeElement = redirectsFocus ? null : this;
    };
  }
  const document = {
    URL: location.href,
    body: { innerText: "" },
    activeElement: null as TextArea | null,
    querySelectorAll: (selector: string) => (selector === "iframe" ? [] : [input]),
    execCommand,
  };
  const input = new TextArea();
  const context = {
    crypto,
    location,
    document,
    getComputedStyle: () => ({ visibility: "visible" }),
    HTMLAnchorElement: class {},
    HTMLInputElement: class {},
    HTMLTextAreaElement: TextArea,
  };
  const run = (args: object) =>
    runInNewContext(
      "(" +
        source +
        ")(" +
        JSON.stringify({ address: location.href, origin: location.origin, ...args }) +
        ")",
      context,
    );
  const typeText = () => {
    const [{ ref: reference }] = run({ operation: "find", locator: { role: "textbox" } }).value
      .controls;
    const expected = run({ operation: "describe", reference }).value;
    return run({ operation: "typeText", reference, expected, value: "第一行\n第二行" });
  };
  expect(typeText().value).toEqual({ performed: "typeText" });
  expect(execCommand).toHaveBeenCalledExactlyOnceWith("insertText", false, "第一行\n第二行");
  expect(input.value).toBe("");
  redirectsFocus = true;
  expect(typeText().error).toMatch(/changed while focusing/);
  expect(execCommand).toHaveBeenCalledTimes(1);
});

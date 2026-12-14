import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

import { buildBrowserPageSource } from "../../../scripts/browser-page-build";

const source = await buildBrowserPageSource("operation");

test("holds and releases a WASD key on the active game canvas without a control ref", () => {
  const location = new URL("https://example.com/");
  const dispatchEvent = vi.fn(() => true);
  const setTimeout = vi.fn<(release: () => void, duration: number) => void>();
  const canvas = {
    isConnected: true,
    matches: () => false,
    dispatchEvent,
    get ownerDocument() {
      return document;
    },
  };
  const document = {
    body: canvas,
    activeElement: canvas,
    defaultView: {
      setTimeout,
      KeyboardEvent: class {
        constructor(
          readonly type: string,
          readonly options: object,
        ) {}
      },
    },
  };
  const run = (holdMs: number) =>
    runInNewContext(
      "(" +
        source +
        ")(" +
        JSON.stringify({
          operation: "press",
          address: location.href,
          origin: location.origin,
          key: "w",
          holdMs,
        }) +
        ")",
      { location, document },
    );
  expect(run(2001).error).toMatch(/invalid key hold/i);
  expect(dispatchEvent).not.toHaveBeenCalled();
  expect(run(350).value).toEqual({ performed: "press" });
  const options = expect.objectContaining({ key: "w", code: "KeyW", keyCode: 87 });
  expect(dispatchEvent.mock.calls).toEqual([
    [expect.objectContaining({ type: "keydown", options })],
    [expect.objectContaining({ type: "keypress", options })],
  ]);
  expect(setTimeout).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 350);
  setTimeout.mock.calls[0]![0]();
  expect(dispatchEvent).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "keyup", options }),
  );
});

test.each([
  { key: "p", code: "KeyP", keyCode: 80, keypress: true },
  { key: "7", code: "Digit7", keyCode: 55, keypress: true },
  { key: "?", code: "Slash", keyCode: 191, shiftKey: true, keypress: true },
  { key: "Tab", code: "Tab", keyCode: 9 },
  { key: "F12", code: "F12", keyCode: 123 },
  { key: "MediaPlayPause", code: "MediaPlayPause", keyCode: 179 },
  { key: "漢", code: "", keyCode: 0, keypress: true },
  { key: "1", code: "Numpad1", keyCode: 97, location: 3, keypress: true, explicitCode: true },
  { key: "a", code: "KeyA", keyCode: 65, ctrlKey: true, keypress: true },
  { key: "Shift", code: "ShiftRight", keyCode: 16, location: 2, explicitCode: true },
])("dispatches page-level events for $key ($code)", (testCase) => {
  const { key, code, keypress, explicitCode, ...expected } = testCase;
  const location = new URL("https://example.com/");
  const dispatchEvent = vi.fn(() => true);
  const document = {
    body: {
      isConnected: true,
      dispatchEvent,
      get ownerDocument() {
        return document;
      },
    },
    defaultView: {
      KeyboardEvent: class {
        constructor(
          readonly type: string,
          readonly options: object,
        ) {}
      },
    },
  };
  const args = {
    operation: "press",
    origin: location.origin,
    address: location.href,
    key,
    ...(explicitCode && { code }),
    ...(expected.ctrlKey && { modifiers: ["Control"] }),
  };
  const result = runInNewContext("(" + source + ")(" + JSON.stringify(args) + ")", {
    document,
    location,
  });
  expect(result.value).toEqual({ performed: "press" });
  const types = keypress ? ["keydown", "keypress", "keyup"] : ["keydown", "keyup"];
  expect(dispatchEvent.mock.calls).toEqual(
    types.map((type) => [
      expect.objectContaining({
        type,
        options: expect.objectContaining({
          key,
          code,
          ...expected,
          ...(key === "Shift" && { shiftKey: type !== "keyup" }),
        }),
      }),
    ]),
  );
});

test("edits a referenced field on key press and rejects redirected focus", () => {
  const location = new URL("https://example.com/");
  const execCommand = vi.fn(() => true);
  let redirectsFocus = false;
  let acceptsKey = true;
  class TextArea {
    tagName = "TEXTAREA";
    isConnected = true;
    value = "";
    ownerDocument = document;
    getAttribute = () => null;
    getBoundingClientRect = () => ({ width: 1, height: 1 });
    matches = () => false;
    dispatchEvent = vi.fn(() => acceptsKey);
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
    defaultView: {
      HTMLAnchorElement: class {},
      HTMLInputElement: class {},
      HTMLTextAreaElement: TextArea,
      KeyboardEvent: class {},
    },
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
  const press = (key: string, modifiers?: string[]) => {
    const [{ ref: reference }] = run({ operation: "find", locator: { role: "textbox" } }).value
      .controls;
    const expected = run({ operation: "describe", reference }).value;
    return run({ operation: "press", reference, expected, key, modifiers });
  };
  expect(press("#").value).toEqual({ performed: "press" });
  expect(execCommand).toHaveBeenCalledExactlyOnceWith("insertText", false, "#");
  expect(press("Backspace").value).toEqual({ performed: "press" });
  expect(execCommand).toHaveBeenLastCalledWith("delete");
  press("a", ["Control"]);
  acceptsKey = false;
  expect(press("@").value).toEqual({ performed: "press", editStatus: "cancelled_by_page" });
  acceptsKey = true;
  execCommand.mockReturnValueOnce(false);
  expect(press("@").value).toEqual({ performed: "press", editStatus: "not_applied" });
  redirectsFocus = true;
  expect(press("@").error).toMatch(/could not be focused/);
  expect(execCommand).toHaveBeenCalledTimes(3);
});

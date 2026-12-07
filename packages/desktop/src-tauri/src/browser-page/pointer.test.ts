import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

import { buildBrowserPageSource } from "../../../scripts/browser-page-build";

const source = await buildBrowserPageSource("operation");

test("finds a custom text control and refuses to click it under an overlay", () => {
  const location = new URL("https://example.com/");
  const page = { cursor: "auto" };
  const click = vi.fn();
  const control = {
    tagName: "DIV",
    innerText: "Create preview",
    cursor: "pointer",
    isConnected: true,
    parentElement: page,
    getAttribute: () => null,
    matches: () => false,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 20, height: 20 }),
    contains: (target: unknown) => target === control,
    get ownerDocument() {
      return document;
    },
    click,
    scrollIntoView: vi.fn(),
  };
  let hit: unknown = page;
  const querySelectorAll = vi.fn((): object[] => []);
  const createTreeWalker = vi.fn(() => ({
    nextNode: vi
      .fn()
      .mockReturnValueOnce({ textContent: control.innerText, parentElement: control }),
  }));
  const document = {
    body: page,
    querySelectorAll,
    createTreeWalker,
    elementFromPoint: () => hit,
  };
  const context = {
    crypto,
    location,
    document,
    getComputedStyle: (el: { cursor: string }) => ({ visibility: "visible", cursor: el.cursor }),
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
  const [match] = run({ operation: "find", locator: { text: "Create preview" } }).value.controls;
  expect(match).toMatchObject({ name: "Create preview", interaction: "pointer" });
  const reference = match.ref;
  const expected = run({ operation: "describe", reference }).value;
  expect(run({ operation: "click", reference, expected }).error).toMatch(/covered/);
  expect(click).not.toHaveBeenCalled();
  control.scrollIntoView.mockImplementationOnce(() => {
    hit = control;
  });
  expect(run({ operation: "click", reference, expected }).value).toEqual({ performed: "click" });
  expect(click).toHaveBeenCalledOnce();
  expect(control.scrollIntoView).toHaveBeenCalledWith({
    block: "center",
    inline: "nearest",
    behavior: "instant",
  });
  createTreeWalker.mockClear();
  querySelectorAll.mockImplementation((...args: unknown[]) =>
    args[0] === "iframe" ? [] : [{ ...control, tagName: "BUTTON" }],
  );
  expect(run({ operation: "find", locator: { text: "Create preview" } }).value.controls).toEqual([
    expect.objectContaining({ name: "Create preview", role: "button" }),
  ]);
  expect(createTreeWalker).not.toHaveBeenCalled();
});

test("finds an unlabeled offscreen control by selector and revalidates it after scrolling", () => {
  const location = new URL("https://example.com/");
  const selector = ".settings-toggle";
  let selected = true;
  let top = 1100;
  let covered = true;
  const click = vi.fn();
  const control = {
    tagName: "DIV",
    isConnected: true,
    getAttribute: () => null,
    matches: (value: string) => selected && value === selector,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top, width: 20, height: 20 }),
    contains: (target: unknown) => target === control,
    get ownerDocument() {
      return document;
    },
    click,
    scrollIntoView: vi.fn(() => {
      top = 100;
    }),
  };
  const document = {
    URL: location.href,
    body: {
      contains: control.contains,
      querySelectorAll: (value: string) => {
        if (value === selector) return [control];
        throw new SyntaxError();
      },
    },
    elementFromPoint: (_x: number, y: number) => (!covered && y < 800 ? control : null),
  };
  const run = (args: object) =>
    runInNewContext(
      "(" +
        source +
        ")(" +
        JSON.stringify({ address: location.href, origin: location.origin, ...args }) +
        ")",
      {
        crypto,
        location,
        document,
        getComputedStyle: () => ({ visibility: "visible", cursor: "auto" }),
        HTMLAnchorElement: class {},
        HTMLInputElement: class {},
        HTMLTextAreaElement: class {},
      },
    );
  const find = () => run({ operation: "find", locator: { selector } }).value.controls[0];
  expect(run({ operation: "find", locator: { selector: "[" } }).error).toMatch(/invalid CSS/i);
  const match = find();
  expect(match).toMatchObject({ name: "", role: "div", selector });
  const reference = match.ref;
  const expected = run({ operation: "describe", reference }).value;
  expect(run({ operation: "press", reference, expected }).error).toMatch(/editable target/i);
  expect(run({ operation: "click", reference, expected }).error).toMatch(/covered/);
  expect(click).not.toHaveBeenCalled();
  expect(top).toBe(100);

  top = 1100;
  covered = false;
  control.scrollIntoView.mockImplementationOnce(() => {
    top = 100;
    selected = false;
  });
  expect(run({ operation: "click", reference, expected }).error).toMatch(/changed while scrolling/);
  expect(click).not.toHaveBeenCalled();

  selected = true;
  top = 1100;
  expect(run({ operation: "click", reference: find().ref, expected }).value).toEqual({
    performed: "click",
  });
  expect(click).toHaveBeenCalledOnce();
  top = 1100;
  expect(run({ operation: "scroll", reference: find().ref, expected }).value).toEqual({
    performed: "scroll",
  });
  expect(top).toBe(100);
  expect(click).toHaveBeenCalledOnce();
});

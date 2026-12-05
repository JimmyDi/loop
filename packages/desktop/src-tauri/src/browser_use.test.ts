import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

const source = readFileSync(new URL("./browser_use.js", import.meta.url), "utf8")
  .trimEnd()
  .replace(/;$/, "");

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
  hit = control;
  expect(run({ operation: "click", reference, expected }).value).toEqual({ performed: "click" });
  expect(click).toHaveBeenCalledOnce();
  createTreeWalker.mockClear();
  querySelectorAll.mockImplementation((...args: unknown[]) =>
    args[0] === "iframe" ? [] : [{ ...control, tagName: "BUTTON" }],
  );
  expect(run({ operation: "find", locator: { text: "Create preview" } }).value.controls).toEqual([
    expect.objectContaining({ name: "Create preview", role: "button" }),
  ]);
  expect(createTreeWalker).not.toHaveBeenCalled();
});

test("fills multiline plain text through the contenteditable editing path", () => {
  const location = new URL("https://example.com/");
  const selectAllChildren = vi.fn();
  const execCommand = vi.fn(() => true);
  const editor = {
    tagName: "DIV",
    isContentEditable: true,
    isConnected: true,
    getAttribute: (name: string) => (name === "data-placeholder" ? "Write here" : null),
    getBoundingClientRect: () => ({ width: 100, height: 100 }),
    matches: () => false,
    focus: () => {
      document.activeElement = editor;
    },
    get ownerDocument() {
      return document;
    },
  };
  const document = {
    body: { innerText: "" },
    activeElement: null as object | null,
    querySelectorAll: (selector: string) => (selector === "iframe" ? [] : [editor, apply]),
    getSelection: () => ({ selectAllChildren }),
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
  const controls = run({ operation: "find", locator: { role: "textbox" } }).value.controls;
  expect(controls).toEqual([
    { ref: expect.any(String), role: "textbox", name: "Write here", fillable: true },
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
  expect(run({ operation: "click", reference: freshApply, expected: applyDetails }).value).toEqual({
    performed: "click",
  });
  expect(apply.click).toHaveBeenCalledOnce();
});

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

test("the embedded script snapshots a control and rejects stale or reused references", () => {
  const click = vi.fn();
  const element = {
    click,
    tagName: "BUTTON",
    innerText: "Continue",
    isConnected: true,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 10, height: 10 }),
    matches: () => false,
  };
  const location = new URL("https://example.com/");
  const execute = {
    address: location.href,
    origin: location.origin,
  };
  const context = {
    crypto,
    location,
    document: {
      readyState: "loading",
      title: "Example",
      body: { innerText: "Welcome" },
      querySelectorAll: () => [element],
    },
    getComputedStyle: () => ({ visibility: "visible" }),
    window: {
      scrollY: 0,
      scrollBy({ top }: { top: number }) {
        this.scrollY += top;
      },
    },
    HTMLAnchorElement: class {},
    HTMLInputElement: class {},
    HTMLTextAreaElement: class {},
  };
  const run = (args: object) =>
    JSON.parse(
      runInNewContext(
        "JSON.stringify((" + source + ")(" + JSON.stringify({ ...execute, ...args }) + "))",
        context,
      ),
    );
  expect(run({ operation: "snapshot" }).value).toHaveProperty("waitingFor");
  context.document.readyState = "interactive";
  expect(run({ operation: "snapshot", waitForText: "Results" }).value).toHaveProperty("waitingFor");
  expect(run({ operation: "find", locator: { text: "Results" } }).value).toEqual({ controls: [] });
  expect(run({ operation: "find", locator: { text: "Results" }, wait: false }).value).toEqual({
    controls: [],
  });
  expect(run({ operation: "find", locator: { text: "Results" }, wait: true }).value).toHaveProperty(
    "waitingFor",
  );
  const snapshot = run({ operation: "snapshot", waitForText: "Welcome" });
  expect(snapshot.value.controls).toEqual([
    { ref: expect.any(String), role: "button", name: "Continue", fillable: false },
  ]);
  const reference = snapshot.value.controls[0].ref;
  const unchanged = run({ operation: "snapshot", since: snapshot.value.snapshotId }).value;
  expect(unchanged).toEqual({
    snapshotId: expect.any(String),
    baseSnapshotId: snapshot.value.snapshotId,
    unchanged: true,
  });
  const expected = run({ operation: "describe", reference }).value;
  element.innerText = "Changed";
  expect(run({ operation: "click", reference, expected }).error).toMatch(/changed/i);
  expect(click).not.toHaveBeenCalled();
  element.innerText = "Continue";
  expect(run({ operation: "click", reference, expected }).value).toEqual({ performed: "click" });
  expect(run({ operation: "click", reference, expected }).error).toMatch(/changed/i);
  expect(click).toHaveBeenCalledOnce();
  const delta = run({ operation: "snapshot", since: unchanged.snapshotId }).value;
  expect(delta).toMatchObject({ removedRefs: [reference], controls: [{ name: "Continue" }] });
  expect(delta).not.toHaveProperty("text");
  const next = delta.controls[0].ref;
  expect(next).not.toBe(reference);
  expect(run({ operation: "scroll", deltaY: 600 }).value).toEqual({
    performed: "scroll",
    scrolledY: 600,
  });
  expect(run({ operation: "describe", reference: next }).error).toMatch(/changed/i);
  expect(run({ operation: "scroll", deltaY: 4001 }).error).toMatch(/invalid scroll/i);
  const full = run({ operation: "snapshot", since: snapshot.value.snapshotId }).value;
  expect(full).toMatchObject({ url: location.href, text: "Welcome" });
  expect(full).not.toHaveProperty("baseSnapshotId");
  const launcher = {
    ...element,
    innerText: "",
    closest: (selector: string) => (selector.includes("header") ? {} : null),
    getAttribute: (name: string) =>
      name === "aria-expanded" ? String(candidates.includes(filterField)) : null,
    querySelector: () => ({
      getAttribute: (name: string) => (name === "href" ? "#icon-filter" : null),
    }),
    click: () => {
      candidates.push(filterField);
    },
  };
  const filterField = {
    ...element,
    closest: (selector: string) => (selector.includes("header") ? {} : null),
    innerText: "",
    tagName: "INPUT",
    type: "text",
    getAttribute: (name: string) => (name === "placeholder" ? "Filter items" : null),
  };
  const candidates = [...Array(61).fill(element), launcher];
  context.document.querySelectorAll = () => candidates;
  const initial = run({ operation: "snapshot" }).value;
  expect(initial.url).toBe(location.href);
  const [first] = initial.controls;
  expect(first).toMatchObject({ role: "button", hint: "#icon-filter", expanded: false });
  const [filter] = run({ operation: "find", locator: { text: "filter" } }).value.controls;
  const details = run({ operation: "describe", reference: filter.ref }).value;
  expect(run({ operation: "click", reference: filter.ref, expected: details }).value).toEqual({
    performed: "click",
  });
  expect(run({ operation: "find", locator: { role: "textbox" } }).value.controls).toEqual([
    expect.objectContaining({ name: "Filter items" }),
  ]);
  context.document.body.innerText = "Filters available";
  const update = run({ operation: "snapshot", since: initial.snapshotId }).value;
  expect(update).toMatchObject({
    text: "Filters available",
    controls: expect.arrayContaining([expect.objectContaining({ name: "Filter items" })]),
    removedRefs: expect.arrayContaining([first.ref]),
  });
});

test("submits through the page's own form and rejects a changed destination", () => {
  const submit = vi.fn();
  const schedule = vi.fn<(action: () => void) => void>();
  const location = new URL("https://example.com/");
  const form = { action: "https://example.com/results", method: "get", target: "" };
  class Input {
    tagName = "INPUT";
    type = "search";
    isConnected = true;
    form = form;
    ownerDocument?: object;
    focus = () => {
      document.activeElement = this;
    };
    dispatchEvent = vi.fn(() => true);
    getAttribute = (name: string) => (name === "aria-label" ? "Search" : null);
    getBoundingClientRect = () => ({ width: 10, height: 10 });
    matches = () => false;
  }
  const input = new Input();
  const document = {
    activeElement: null as Input | null,
    title: "Example",
    body: { innerText: "Welcome" },
    querySelectorAll: (selector: string) => (selector === "iframe" ? [] : [input]),
    defaultView: {
      HTMLInputElement: Input,
      HTMLAnchorElement: class {},
      HTMLTextAreaElement: class {},
      HTMLFormElement: { prototype: { requestSubmit: submit } },
      KeyboardEvent: class {
        constructor(
          readonly type: string,
          readonly options: object,
        ) {}
      },
    },
  };
  input.ownerDocument = document;
  const context = {
    crypto,
    location,
    document,
    URL,
    setTimeout: schedule,
    getComputedStyle: () => ({ visibility: "visible" }),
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
  const [control] = run({ operation: "snapshot" }).value.controls;
  expect(control).toMatchObject({ role: "searchbox", submittable: true });
  const reference = control.ref;
  const expected = run({ operation: "describe", reference }).value;
  expect(run({ operation: "submit", reference, expected }).value).toEqual({ requested: "submit" });
  form.action = "https://example.com/other";
  schedule.mock.calls[0]![0]();
  expect(submit).not.toHaveBeenCalled();

  const next = run({ operation: "snapshot" }).value.controls[0].ref;
  const current = run({ operation: "describe", reference: next }).value;
  expect(run({ operation: "submit", reference: next, expected: current }).value).toEqual({
    requested: "submit",
  });
  schedule.mock.calls[1]![0]();
  expect(submit).toHaveBeenCalledOnce();
  expect(submit.mock.contexts[0]).toBe(form);

  const keyboardRef = run({ operation: "snapshot" }).value.controls[0].ref;
  const details = run({ operation: "describe", reference: keyboardRef }).value;
  expect(
    run({ operation: "press", reference: keyboardRef, expected: details, key: "Enter" }).value,
  ).toEqual({ performed: "press" });
  expect(input.dispatchEvent.mock.calls).toEqual(
    ["keydown", "keypress", "keyup"].map((type) => [
      expect.objectContaining({
        type,
        options: expect.objectContaining({ key: "Enter", keyCode: 13 }),
      }),
    ]),
  );
});

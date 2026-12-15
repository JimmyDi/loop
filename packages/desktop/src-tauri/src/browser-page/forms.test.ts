import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

import { buildBrowserPageSource } from "../../../scripts/browser-page-build";

const source = await buildBrowserPageSource("operation");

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

test("handles forms when global URL lacks URL.parse or action is non-string", () => {
  const location = new URL("https://example.com/creator/column");
  class LegacyURL extends URL {}
  Object.defineProperty(LegacyURL, "parse", { value: undefined });
  const form: { action: unknown; method: string; target: string } = {
    action: "/submit",
    method: "get",
    target: "",
  };
  class Input {
    tagName = "INPUT";
    type = "text";
    isConnected = true;
    form = form;
    value = "";
    ownerDocument?: object;
    focus = () => {
      document.activeElement = this;
    };
    dispatchEvent = vi.fn(() => true);
    getAttribute = (name: string) => (name === "aria-label" ? "Column name" : null);
    getBoundingClientRect = () => ({ width: 100, height: 32 });
    matches = () => false;
  }
  const input = new Input();
  const document = {
    activeElement: null as Input | null,
    title: "Column",
    body: { innerText: "Column" },
    querySelectorAll: (selector: string) => (selector === "iframe" ? [] : [input]),
    defaultView: {
      HTMLInputElement: Input,
      HTMLAnchorElement: class {},
      HTMLTextAreaElement: class {},
      HTMLFormElement: { prototype: { requestSubmit: vi.fn() } },
    },
  };
  input.ownerDocument = document;
  const context = {
    crypto,
    location,
    document,
    URL: LegacyURL,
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
  expect(control).toMatchObject({ role: "textbox", submittable: true });

  form.action = { tagName: "INPUT" };
  const [nonStringControl] = run({ operation: "find", locator: { role: "textbox" } }).value
    .controls;
  expect(nonStringControl).toMatchObject({ role: "textbox" });
  expect(nonStringControl.submittable).toBeUndefined();
});

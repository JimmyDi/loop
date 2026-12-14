import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

import { buildBrowserPageSource } from "../../../scripts/browser-page-build";

const source = await buildBrowserPageSource("operation");

test("uploads to the approved file input when the host reorders its metadata keys", () => {
  const location = new URL("https://example.com/");
  class TestFile {
    constructor(
      _bytes: Uint8Array[],
      readonly name: string,
    ) {}
  }
  const input = {
    tagName: "INPUT",
    type: "file",
    accept: "image/png",
    multiple: true,
    isConnected: true,
    files: [] as TestFile[],
    matches: () => false,
    closest: () => null,
    getAttribute: () => null,
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
    get ownerDocument() {
      return document;
    },
    dispatchEvent: vi.fn(),
  };
  const document = {
    body: {},
    querySelectorAll: (selector: string) => (selector === "iframe" ? [] : [input]),
    defaultView: {
      location,
      HTMLAnchorElement: class {},
      HTMLInputElement: class {},
      HTMLTextAreaElement: class {},
      File: TestFile,
      Event,
      DataTransfer: class {
        files: TestFile[] = [];
        items = { add: (file: TestFile) => this.files.push(file) };
      },
    },
  };
  const run = (args: object) =>
    runInNewContext(
      "(" +
        source +
        ")(" +
        JSON.stringify({ address: location.href, origin: location.origin, ...args }) +
        ")",
      { location, document, crypto, atob },
    );
  const [{ ref: reference }] = run({ operation: "find", locator: { role: "file" } }).value.controls;
  const detail = run({ operation: "describe", reference }).value;
  const file = { accept: "image/png", directory: false, multiple: true };
  const request = {
    operation: "setFiles",
    reference,
    files: [{ name: "cover.png", type: "image/png", data: "AA==" }],
  };
  expect(
    run({ ...request, expected: { ...detail, file: { ...file, multiple: false } } }).error,
  ).toMatch(/changed after approval/);
  expect(input.dispatchEvent).not.toHaveBeenCalled();
  expect(run({ ...request, expected: { ...detail, file } }).value).toEqual({
    status: "selected",
    names: ["cover.png"],
  });
  expect(input.dispatchEvent.mock.calls.map(([event]) => event.type)).toEqual(["input", "change"]);
});

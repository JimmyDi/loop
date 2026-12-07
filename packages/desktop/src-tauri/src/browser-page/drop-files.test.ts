import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

import { buildBrowserPageSource } from "../../../scripts/browser-page-build";

const source = await buildBrowserPageSource("operation");

test.each([
  "partial",
  "covered",
  "outside",
  "scrollable",
  "changed while scrolling",
  "covered during drag",
  "passive label",
  "passive label with overlay",
])("checks the hit target for a %s drop region", (scenario) => {
  const location = new URL("https://example.com/");
  const label = "Drop a video here";
  const dataItem = vi.fn();
  const dispatchEvent = vi.fn<(event: { type: string; options: object }) => void>();
  let left = ["outside", "scrollable", "changed while scrolling"].includes(scenario) ? 600 : 250;
  const passive = scenario.startsWith("passive label");
  const receiver = { isConnected: true, matches: () => false, dispatchEvent };
  const overlay = { isConnected: true, matches: () => false };
  const drop = {
    parentElement: receiver,
    tagName: "DIV",
    innerText: label,
    isConnected: true,
    scrollIntoView: vi.fn(() => {
      if (scenario === "scrollable") left = 250;
      if (scenario === "changed while scrolling") drop.isConnected = false;
    }),
    getAttribute: () => null,
    getBoundingClientRect: () => ({
      left,
      right: left + 850,
      top: 100,
      bottom: 700,
      width: 850,
      height: 600,
    }),
    matches: () => false,
    closest: () => null,
    contains: (hit: unknown): boolean => hit === drop,
    get ownerDocument() {
      return document;
    },
    dispatchEvent,
  };
  const document = {
    body: {},
    documentElement: { clientWidth: 550, clientHeight: 800 },
    querySelectorAll: () => [],
    createTreeWalker: () => ({
      nextNode: vi.fn().mockReturnValueOnce({ parentElement: drop, textContent: label }),
    }),
    elementFromPoint: (x: number) =>
      x >= left &&
      x < 550 &&
      scenario !== "covered" &&
      !(scenario === "covered during drag" && dispatchEvent.mock.calls.length)
        ? passive
          ? scenario.endsWith("overlay")
            ? overlay
            : receiver
          : drop
        : null,
    defaultView: {
      location,
      HTMLAnchorElement: class {},
      HTMLInputElement: class {},
      HTMLTextAreaElement: class {},
      DataTransfer: class {
        items = { add: dataItem };
      },
      File: class {},
      DragEvent: class {
        constructor(
          readonly type: string,
          readonly options: object,
        ) {}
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
      {
        location,
        document,
        crypto,
        atob,
        getComputedStyle: (element: unknown) => ({
          visibility: "visible",
          pointerEvents: passive && element === drop ? "none" : "auto",
        }),
      },
    );
  const [{ ref: reference }] = run({
    operation: "find",
    locator: { role: "dropzone", text: label },
  }).value.controls;
  const expected = run({ operation: "describe", reference }).value;
  const result = run({
    operation: "dropFiles",
    reference,
    expected,
    files: [{ name: "sample.mp4", type: "video/mp4", data: "AA==" }],
  });
  if (["partial", "passive label", "scrollable"].includes(scenario)) {
    expect(result.value).toEqual({ status: "dispatched", names: ["sample.mp4"] });
    expect(dispatchEvent.mock.calls.map(([event]) => event.type)).toEqual([
      "dragenter",
      "dragover",
      "drop",
    ]);
    expect(dispatchEvent.mock.calls[2]![0].options).toMatchObject({ clientX: 400, clientY: 400 });
  } else if (scenario === "covered during drag") {
    expect(result.error).toMatch(/changed during the operation/);
    expect(dispatchEvent).toHaveBeenCalledOnce();
  } else {
    expect(result.error).toMatch(
      /outside the viewport after scrolling|no unobstructed hit target|changed while scrolling/,
    );
    expect(dataItem).not.toHaveBeenCalled();
    expect(dispatchEvent).not.toHaveBeenCalled();
  }
});

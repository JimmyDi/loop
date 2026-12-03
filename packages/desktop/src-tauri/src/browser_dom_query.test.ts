import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

const source = readFileSync(new URL("./browser_dom_query.js", import.meta.url), "utf8")
  .trimEnd()
  .replace(/;$/, "");

test("reads 200 textless grid cells and optional styles in DOM order", () => {
  const address = "https://example.com/";
  const bounds = { x: 4, y: 8, width: 10, height: 10 };
  const cell = {
    localName: "b",
    classList: [],
    closest: () => null,
    getBoundingClientRect: () => bounds,
  };
  const filled = { ...cell, classList: ["filled"] };
  const protectedInput = { ...cell, closest: () => ({}) };
  const querySelectorAll = vi.fn(() => [protectedInput, filled, ...Array(199).fill(cell)]);
  const querySelector = vi.fn(() => ({ querySelectorAll }));
  const document = { readyState: "complete", body: { querySelector } };
  const getComputedStyle = (element: typeof cell) => ({
    visibility: "visible",
    getPropertyValue: () => (element === filled ? "rgb(10, 20, 30)" : "rgba(0, 0, 0, 0)"),
  });
  const run = (query: object, url = address, origin = new URL(address).origin) =>
    runInNewContext("(" + source + ")(" + JSON.stringify({ origin, address: url, query }) + ")", {
      crypto,
      document,
      location: new URL(address),
      getComputedStyle,
    });

  const result = run({
    scope: ".grid",
    selector: "b",
    limit: 200,
    rect: true,
    styles: ["background-color"],
  });
  expect(result.value.elements).toHaveLength(200);
  expect(result.value.elements[0]).toEqual({
    tag: "b",
    classes: ["filled"],
    rect: bounds,
    styles: { "background-color": "rgb(10, 20, 30)" },
  });
  expect(result.value.elements[1]).toEqual({
    tag: "b",
    rect: bounds,
    styles: { "background-color": "rgba(0, 0, 0, 0)" },
  });
  expect(result.value.truncated).toBe(false);
  expect(querySelector).toHaveBeenCalledExactlyOnceWith(".grid");
  expect(querySelectorAll).toHaveBeenCalledExactlyOnceWith("b");

  expect(run({ scope: ".grid", selector: "b", limit: 1 }).value).toEqual({
    elements: [{ tag: "b", classes: ["filled"] }],
    truncated: true,
  });
  expect(run({ selector: "b" }, address + "other").value).toEqual({
    waitingFor: "same-site navigation",
  });
  expect(run({ selector: "b" }, address, "https://example.org").error).toMatch(/page changed/i);
  expect(querySelectorAll).toHaveBeenCalledTimes(2);
  querySelectorAll.mockImplementationOnce(() => {
    throw new SyntaxError("invalid selector");
  });
  expect(run({ scope: ".grid", selector: "[" }).error).toMatch(/invalid DOM query selector/i);
});

test("projects fields and sends smaller indexed updates for the same ordered nodes", () => {
  const address = "http://example.com/";
  const cell = () => ({
    localName: "b",
    id: "cell",
    classList: ["empty"],
    closest: () => null,
    getBoundingClientRect: () => ({ width: 10, height: 10 }),
  });
  const cells = Array.from({ length: 200 }, cell);
  const document = { body: { querySelectorAll: () => cells } };
  const run = (options: object = {}) =>
    runInNewContext(
      "(" +
        source +
        ")(" +
        JSON.stringify({
          origin: "http://example.com",
          address,
          query: { selector: "b", limit: 200, fields: ["classes"], ...options },
        }) +
        ")",
      {
        crypto,
        document,
        location: new URL(address),
        getComputedStyle: () => ({ visibility: "visible", getPropertyValue: () => "red" }),
      },
    ).value;

  const first = run();
  expect(first.elements[0]).toEqual({ classes: ["empty"] });
  expect(run({ fields: [], styles: ["color"] }).elements[0]).toEqual({ styles: { color: "red" } });
  cells[10]!.classList = ["filled"];
  const delta = run({ since: first.queryId });
  expect(delta).toEqual({
    queryId: expect.any(String),
    baseQueryId: first.queryId,
    changes: [{ index: 10, element: { classes: ["filled"] } }],
  });
  expect(JSON.stringify(delta).length).toBeLessThan(JSON.stringify(first).length / 10);
  const unchanged = run({ since: delta.queryId });
  expect(unchanged.changes).toEqual([]);
  cells.reverse();
  const reordered = run({ since: unchanged.queryId });
  expect(reordered.elements[189]).toEqual({ classes: ["filled"] });
  expect(run({ since: reordered.queryId, fields: ["id"] }).elements[0]).toEqual({ id: "cell" });
  expect(run({ since: first.queryId }).elements).toHaveLength(200);
  expect(run({ limit: 1 }).queryId).toBeUndefined();
  expect(run({ fields: ["value"] })).toBeUndefined();
});

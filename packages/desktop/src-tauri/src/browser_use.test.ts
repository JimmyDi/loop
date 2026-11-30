import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

const source = readFileSync(new URL("./browser_use.js", import.meta.url), "utf8")
  .trimEnd()
  .replace(/;$/, "");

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
      title: "Example",
      body: { innerText: "Welcome" },
      querySelectorAll: () => [element],
    },
    getComputedStyle: () => ({ visibility: "visible" }),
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
  const snapshot = run({ operation: "snapshot" });
  expect(snapshot.value.controls).toEqual([
    { ref: expect.any(String), role: "button", name: "Continue", fillable: false },
  ]);
  const reference = snapshot.value.controls[0].ref;
  const expected = run({ operation: "describe", reference }).value;
  element.innerText = "Changed";
  expect(run({ operation: "click", reference, expected }).error).toMatch(/changed/i);
  expect(click).not.toHaveBeenCalled();
  element.innerText = "Continue";
  expect(run({ operation: "click", reference, expected }).value).toEqual({ performed: "click" });
  expect(run({ operation: "click", reference, expected }).error).toMatch(/changed/i);
  expect(click).toHaveBeenCalledOnce();
});

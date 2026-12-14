import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

import { buildBrowserPageSource } from "../../../scripts/browser-page-build";

const source = await buildBrowserPageSource("operation");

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
  expect(run({ operation: "snapshot", waitForText: "Results" }).value).toEqual({
    waitingFor: "the requested visible text",
    page: { title: "Example", url: location.href, text: "Welcome" },
  });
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

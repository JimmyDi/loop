import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { panelSearchTarget } from "./panel-search";

beforeEach(() => {
  vi.stubGlobal("window", { location: { origin: "https://loop.example" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test.each([
  ["docs.example.org/a?b=c", "https://docs.example.org/a?b=c"],
  ["localhost:3000/path", "http://localhost:3000/path"],
  ["127.0.0.1:3000", "http://127.0.0.1:3000/"],
  ["[::1]:8000/", "http://[::1]:8000/"],
  ["https://example.org/Hello World", "https://example.org/Hello%20World"],
])("recognizes %s as an address", (input, expected) => {
  const target = panelSearchTarget(input);
  expect(target?.kind).toBe("address");
  expect(target?.url.href).toBe(expected);
});

test.each([
  "a.b example",
  "site:example.org docs",
  "C++ & C#",
  "src/main.ts",
  "1.2 + 3",
  "TypeError: missing argument",
  "v1.2.3",
  "3.14",
])("keeps %s intact as a Google query", (input) => {
  const target = panelSearchTarget(input);
  expect(target?.kind).toBe("google");
  expect(target?.url.searchParams.get("q")).toBe(input);
});

test.each([
  "",
  "https://loop.example/",
  "data:text/html,hello",
  "https://user@example.org",
  "javascript:alert(1)",
  "javascript: alert(1)",
  "https://",
  "file:///example",
])("rejects %s without falling back to a web search", (input) => {
  expect(panelSearchTarget(input)).toBeUndefined();
});

// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";

import {
  clearBrowserHistory,
  findBrowserHistory,
  forgetBrowserTab,
  recordBrowserPage,
  removeBrowserPage,
} from "./browser-history";

afterEach(() => {
  localStorage.clear();
  forgetBrowserTab("tab");
  vi.restoreAllMocks();
});

test("completed pages are local, newest first and deduplicated across tabs", () => {
  const docs = "https://example.org/guide";
  const about = "https://example.org/about";
  const now = vi.spyOn(Date, "now").mockReturnValue(10);
  recordBrowserPage("tab", docs, "Guide");
  now.mockReturnValue(20);
  recordBrowserPage("tab", about, "About");
  now.mockReturnValue(30);
  recordBrowserPage("tab", docs, "Reference");
  now.mockReturnValue(40);
  recordBrowserPage("tab", docs, "Reference Manual");
  expect(findBrowserHistory("EXAMPLE").map((page) => page.url)).toEqual([docs, about]);
  expect(findBrowserHistory("manual")).toEqual([
    { url: docs, title: "Reference Manual", visited: 30 },
  ]);
  expect(clearBrowserHistory(25)).toBe(true);
  recordBrowserPage("tab", docs, "Changed title");
  expect(findBrowserHistory("").map((page) => page.url)).toEqual([about]);
  expect(removeBrowserPage(about)).toBe(true);
  expect(findBrowserHistory("")).toEqual([]);
  forgetBrowserTab("tab");
  recordBrowserPage("tab", docs, "Reference");
  expect(findBrowserHistory("")).toHaveLength(1);
});

test("excludes credentials, private callback parameters, Loop itself and invalid pages", () => {
  for (const url of [
    "file:///sample",
    "javascript:void(0)",
    "https://user@example.org/",
    window.location.origin + "/",
    "https://example.org/?access_token=placeholder",
    "https://example.org/#code=placeholder",
  ])
    recordBrowserPage("tab", url, "Sample");
  expect(findBrowserHistory("")).toEqual([]);
  localStorage.setItem("loop.web.browserHistory", "[null,{}]");
  expect(findBrowserHistory("")).toEqual([]);
});

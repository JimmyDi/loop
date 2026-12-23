import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";
import { buildBrowserPageSource } from "../../../scripts/browser-page-build";

const source = await buildBrowserPageSource("operation");
const query = await buildBrowserPageSource("dom-query");

test.each([
  ["/login", "扫码登录 短信登录", "sign-in required"],
  ["/", "安全验证", "verification required"],
  ["/", "Too many requests", "access restricted"],
])("blocks %s %s before waits, queries and writes", (path, text, reason) => {
  const location = new URL(path, "https://example.test");
  const document = { body: { innerText: text }, title: "Fixture" };
  const context = { location, document, window: { scrollBy: vi.fn() } };
  for (const operation of ["query", "snapshot", "scroll"]) {
    const result = runInNewContext(
      "(" +
        (operation === "query" ? query : source) +
        ")(" +
        JSON.stringify({
          operation,
          origin: location.origin,
          address: location.href,
          waitForText: "missing",
          deltaY: 1,
        }) +
        ")",
      context,
    );
    expect(result.error).toBe("Browser paused: " + reason);
  }
  expect(context.window.scrollBy).not.toHaveBeenCalled();
});

test("a normal article mentioning login does not pause scroll", () => {
  const location = new URL("https://example.test/");
  const document = { body: { innerText: "A guide to sign in and account settings" } };
  const scrollBy = vi.fn();
  runInNewContext(
    "(" + source + ")({operation:'scroll',deltaY:1,origin:location.origin,address:location.href})",
    { location, document, window: { scrollBy } },
  );
  expect(scrollBy).toHaveBeenCalledOnce();
});

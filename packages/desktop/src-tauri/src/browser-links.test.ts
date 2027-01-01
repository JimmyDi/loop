import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { chromium } from "playwright-core";
import { expect, test } from "vitest";

const script = readFileSync(new URL("./browser-links.js", import.meta.url), "utf8");

const click = (
  options: { target?: string; protocol?: string; download?: boolean; trusted?: boolean } = {},
) => {
  const anchor = {
    target: options.target ?? "_blank",
    protocol: options.protocol ?? "https:",
    hasAttribute: (name: string) => name === "download" && options.download,
  };
  const event = {
    button: 0,
    isTrusted: options.trusted ?? true,
    target: { closest: () => anchor },
  };
  let restore: (() => void) | undefined;
  const window = {
    addEventListener: (type: string, listener: (value: typeof event) => void) => {
      if (type === "click") listener(event);
    },
  };
  runInNewContext(script, {
    window,
    setTimeout: (callback: () => void) => {
      restore = callback;
    },
  });
  return { anchor, restore };
};

test("retargets a user click only for the duration of the link activation", () => {
  const { anchor, restore } = click({ target: "_BLANK" });
  expect(anchor.target).toBe("_self");
  restore?.();
  expect(anchor.target).toBe("_BLANK");
});

test("leaves downloads, non-web links, scripted clicks and named frames alone", () => {
  expect(click({ download: true }).anchor.target).toBe("_blank");
  expect(click({ protocol: "mailto:" }).anchor.target).toBe("_blank");
  expect(click({ trusted: false }).anchor.target).toBe("_blank");
  expect(click({ target: "details" }).anchor.target).toBe("details");
});

test.runIf(process.env.LOOP_TEST_CHROMIUM === "1")(
  "follows new-window links in the panel tab and keeps the original page in history",
  async () => {
    const browser = await chromium
      .launch({ channel: "chrome", chromiumSandbox: true })
      .catch(() => chromium.launch({ channel: "msedge", chromiumSandbox: true }));
    try {
      const tab = await browser.newPage();
      await tab.addInitScript({ content: script });
      const home = "https://example.test/";
      const links = ["map", "live", "forum"];
      const html = links
        .map((name) => `<a href="//${name}.example.test/" target="_blank"><span>${name}</span></a>`)
        .join(" ");
      await tab.context().route("**/*", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: route.request().url() === home ? html : "Destination",
        }),
      );
      await tab.goto(home);
      for (const name of links) {
        await tab.getByText(name).click();
        await tab.waitForURL(`https://${name}.example.test/`, { timeout: 2000 });
        expect(tab.context().pages()).toHaveLength(1);
        await tab.goBack();
        expect(tab.url()).toBe(home);
      }
    } finally {
      await browser.close();
    }
  },
);

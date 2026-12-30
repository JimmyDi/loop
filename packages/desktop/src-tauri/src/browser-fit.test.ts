import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { chromium } from "playwright-core";
import { expect, test } from "vitest";

const script = readFileSync(new URL("./browser-fit.js", import.meta.url), "utf8");

const page = (width: number, minimum: number) => {
  const events = new EventTarget();
  const style = { zoom: "" };
  const root = {
    style,
    clientWidth: width,
    get scrollWidth() {
      return Math.max(this.clientWidth, minimum * Number(style.zoom || 1));
    },
  };
  let frame: FrameRequestCallback | undefined;
  const update = (event: string) => {
    events.dispatchEvent(new Event(event));
    const render = frame;
    frame = undefined;
    render?.(0);
  };
  runInNewContext(script, {
    window: Object.assign(events, { self: events, top: events }),
    document: Object.assign(events, { documentElement: root, scrollingElement: root, body: {} }),
    getComputedStyle: () => ({ zoom: style.zoom || "1", overflowX: "visible" }),
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  update("DOMContentLoaded");
  return { root, style, update };
};

test("fits desktop content from its natural width and restores it as the panel grows", () => {
  const { root, style, update } = page(600, 1000);
  expect(root.scrollWidth).toBe(600);
  root.clientWidth = 800;
  update("resize");
  expect(Number(style.zoom)).toBeCloseTo(0.8);
  root.clientWidth = 1200;
  update("resize");
  expect(style.zoom).toBe("");
});

test("leaves responsive layouts and site-controlled zoom alone", () => {
  const { root, style, update } = page(600, 500);
  expect(style.zoom).toBe("");
  style.zoom = "1.2";
  root.clientWidth = 320;
  update("resize");
  expect(style.zoom).toBe("1.2");
});

test("limits automatic reduction and yields to an explicit WebView zoom", () => {
  const { style, update } = page(320, 1000);
  expect(Number(style.zoom)).toBe(0.5);
  update("loop-browser-zoom");
  update("resize");
  expect(style.zoom).toBe("");
});

test.runIf(process.env.LOOP_TEST_CHROMIUM === "1")(
  "reflows at native breakpoints and fits a fixed desktop layout without reloading",
  async () => {
    const browser = await chromium
      .launch({ channel: "chrome", chromiumSandbox: true })
      .catch(() => chromium.launch({ channel: "msedge", chromiumSandbox: true }));
    try {
      const tab = await browser.newPage({ viewport: { width: 685, height: 800 } });
      await tab.addInitScript({ content: script });
      const html =
        "<!doctype html><style>body{margin:0;min-width:1100px}" +
        "@media(max-width:500px){body{min-width:0}}</style><input>";
      await tab.goto("data:text/html," + encodeURIComponent(html));
      await tab.fill("input", "draft");
      for (const width of [685, 900, 400, 750, 1200]) {
        await tab.setViewportSize({ width, height: 800 });
        await tab.waitForFunction(
          (width) => {
            const root = document.documentElement;
            return (
              innerWidth === width &&
              root.scrollWidth === width &&
              Math.abs(document.body.getBoundingClientRect().width - width) < 1 &&
              (width > 500 && width < 1100
                ? Number(getComputedStyle(root).zoom) < 1
                : !root.style.zoom)
            );
          },
          width,
          { timeout: 2000 },
        );
      }
      expect(await tab.inputValue("input")).toBe("draft");
    } finally {
      await browser.close();
    }
  },
);

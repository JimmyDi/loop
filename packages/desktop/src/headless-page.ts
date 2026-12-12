import type { BrowserTransport } from "@loop/web-ui";
import type { BrowserContext, Page } from "playwright-core";

import { readBrowserPageSource } from "./browser-page-source";
import { inspectPngColor } from "./screenshot-color";

type Request = Parameters<BrowserTransport>[0];

const evaluate = async (
  page: Page,
  expression: string,
  timeout: number,
  signal: AbortSignal,
): Promise<unknown> => {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  deadline.throwIfAborted();
  const result = Promise.withResolvers<unknown>();
  const abort = () => {
    // Closing the stalled page also discards any queued evaluations.
    void page.close().catch(() => {});
    result.reject(signal.aborted ? signal.reason : new Error("Browser operation timed out"));
  };
  deadline.addEventListener("abort", abort, { once: true });
  void page.evaluate(expression).then(result.resolve, result.reject);
  try {
    return await result.promise;
  } finally {
    deadline.removeEventListener("abort", abort);
  }
};

export const website = (value: string) => {
  const url = URL.parse(value);
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password)
    return undefined;
  return url;
};

export class HeadlessPages {
  private active?: string;
  private tabs = new Map<string, Page>();

  constructor(
    readonly context: BrowserContext,
    private readonly scripts: string,
    private readonly allowed: (url: URL) => boolean,
  ) {}

  get size() {
    return this.tabs.size;
  }

  tabDetails() {
    return [...this.tabs.keys()].map((id) => {
      const address = this.controlledPage(id)?.url();
      return { id, site: address ? new URL(address).host : undefined };
    });
  }

  controlledPage(tabId = this.active) {
    const page = tabId ? this.tabs.get(tabId) : undefined;
    const url = page && website(page.url());
    return url && this.allowed(url) ? page : undefined;
  }

  async execute(request: Request, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    const { operation } = request;
    if (operation === "availability") throw new Error("Invalid headless browser operation");
    if (operation === "list") {
      return {
        tabs: [...this.tabs].flatMap(([id, page]) =>
          website(page.url()) ? [{ id, url: page.url() }] : [],
        ),
      };
    }
    if (operation === "select" || operation === "close") {
      const id = request.tabId;
      const page = id && this.tabs.get(id);
      if (!id || !page || page.url() !== request.expected?.url)
        throw new Error("Browser tab or site changed. Take a new snapshot.");
      if (operation === "close") await page.close();
      else this.active = id;
      return operation === "close" ? { closed: id } : { selected: id };
    }
    const page = this.active ? this.tabs.get(this.active) : undefined;
    const timeout = Math.min(request.timeoutMs ?? 5_000, 5_000);
    if (operation === "open") {
      const address = website(request.url);
      if (!address || !this.allowed(address))
        throw new Error("This address cannot open in Chromium");
      const previous = this.active;
      const target = !page || request.newTab ? await this.addPage(signal) : page;
      try {
        signal.throwIfAborted();
        if (target.url() !== address.href) {
          await target.goto(address.href, { waitUntil: "commit", timeout });
        }
      } catch (error) {
        if (target !== page && !website(target.url())) {
          await target.close().catch(() => {});
          if (previous && this.tabs.has(previous)) this.active = previous;
        }
        throw error;
      }
      return { opened: address.href };
    }
    if (!page) throw new Error("Open a browser tab in this chat first");
    const address = website(page.url());
    if (!address || !this.allowed(address)) throw new Error("Browser page is not ready");
    const tab = "browser-" + this.active;
    const { href, origin } = address;
    if (operation === "inspect") return { tab, origin, address: href };
    if (!("expected" in request)) throw new Error("Browser operation target is missing");
    const expected: Record<string, unknown> | undefined = request.expected;
    const observing = operation === "snapshot" || operation === "find" || operation === "query";
    if (
      expected?.tab !== tab ||
      expected.origin !== origin ||
      (!observing && expected.address !== href)
    )
      throw new Error("Browser tab or site changed. Take a new snapshot.");
    if (operation === "chooseFiles" || operation === "fileSelection")
      throw new Error(
        "The system file picker needs a desktop browser. Use setFiles or dropFiles in Chromium.",
      );
    if (operation === "focusPointer") return {};
    if (operation === "zoom") throw new Error("Page zoom requires the built-in WebView.");
    if (operation === "reload") {
      await page.reload({ waitUntil: "commit", timeout });
      return { performed: "reload" };
    }
    if (operation === "screenshot") {
      const capture = await page.screenshot({ type: "jpeg", quality: 75, scale: "css", timeout });
      signal.throwIfAborted();
      if (page.url() !== href || "browser-" + this.active !== tab)
        throw new Error("Browser tab or site changed. Take a new screenshot.");
      if (capture.length > 2 * 1024 * 1024) throw new Error("Browser screenshot is too large");
      if (!request.color) return { data: capture.toString("base64") };
      const lossless = await page.screenshot({ type: "png", scale: "css", timeout });
      signal.throwIfAborted();
      if (page.url() !== href || "browser-" + this.active !== tab)
        throw new Error("Browser tab or site changed. Take a new screenshot.");
      return {
        data: capture.toString("base64"),
        visual: inspectPngColor(lossless, request.color, request.point),
      };
    }
    const source = await readBrowserPageSource(this.scripts, operation);
    signal.throwIfAborted();
    const args = JSON.stringify({ ...request, origin, address: href });
    const result = await evaluate(page, "(" + source + ")(" + args + ")", timeout, signal).catch(
      (error: unknown) => {
        if (error instanceof Error && error.message.includes("Execution context was destroyed"))
          throw new Error("Browser page changed");
        throw error;
      },
    );
    if (!result || typeof result !== "object") throw new Error("Invalid browser response");
    if ("error" in result && typeof result.error === "string") throw new Error(result.error);
    if (!("ok" in result) || result.ok !== true || !("value" in result))
      throw new Error("Browser page did not return a result");
    if (JSON.stringify(result).length > 128_000)
      throw new Error("Browser response exceeded its size limit");
    if (operation === "hover" || operation === "clickAt") {
      const point = result.value as { x?: number; y?: number } | null;
      if (
        !point ||
        typeof point.x !== "number" ||
        typeof point.y !== "number" ||
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y)
      )
        throw new Error("Invalid browser pointer position");
      signal.throwIfAborted();
      if (page.url() !== href || "browser-" + this.active !== tab)
        throw new Error("Browser tab or site changed. Observe the target again.");
      if (operation === "clickAt") await page.mouse.click(point.x, point.y);
      else await page.mouse.move(point.x, point.y);
      return { performed: operation };
    }
    return result.value;
  }

  private async addPage(signal: AbortSignal) {
    const page = await this.context.newPage();
    if (signal.aborted) {
      await page.close();
      signal.throwIfAborted();
    }
    const id = crypto.randomUUID();
    this.active = id;
    this.tabs.set(id, page);
    page.on("popup", (popup) => void popup.close().catch(() => {}));
    page.on("close", () => {
      this.tabs.delete(id);
      if (this.active === id) this.active = [...this.tabs.keys()].at(-1);
    });
    return page;
  }
}

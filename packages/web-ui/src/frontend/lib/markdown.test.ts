import { expect, test } from "vitest";
import { JSDOM } from "jsdom";

test("Markdown sanitizer rejects scripts and unsafe links, retaining tables and math", async () => {
  // DOMPurify requires a supported DOM implementation for sanitizer assertions.
  const { window } = new JSDOM("<!doctype html><html><body></body></html>");
  const previous = { window: globalThis.window, document: globalThis.document };

  Object.assign(globalThis, { window, document: window.document });

  try {
    const { renderMarkdown } = await import("./markdown");
    const { mathParser } = await import("./markdown-math");
    const html = renderMarkdown(
      "<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[bad](javascript:alert(1))\n\n| A |\n| - |\n| B |\n\n$$x^2$$",
      "Copy",
      "Table",
      { math: mathParser },
    );

    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("markdown-table-scroll");
    expect(html).toContain("katex");
    const images = renderMarkdown(
      "![Local](<file:///tmp/screen%20shot.png>)\n\n![Relative](shots/result.png)\n\n![Remote](https://example.test/image.png)",
      "Copy",
      "Table",
      {},
      "session-one",
    );
    const root = window.document.createElement("div");
    root.innerHTML = images;
    expect([...root.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([
      "/api/sessions/session-one/images?path=%2Ftmp%2Fscreen%20shot.png",
      "/api/sessions/session-one/images?path=shots%2Fresult.png",
      "https://example.test/image.png",
    ]);
    root.innerHTML = renderMarkdown(
      '[PDF](artifacts/report.pdf)\n\n[Video](<movie%20clip.mp4>)\n\n[Website](https://example.test)\n\n<a data-session-file="true" href="https://other.test">Other</a>',
      "Copy",
      "Table",
      {},
      "session-one",
    );
    expect(
      [...root.querySelectorAll("a[data-session-file]")].map((a) => a.getAttribute("href")),
    ).toEqual([
      "/api/sessions/session-one/files?path=artifacts%2Freport.pdf",
      "/api/sessions/session-one/files?path=movie%20clip.mp4",
    ]);
    expect(root.querySelector('a[href="https://example.test"]')!.getAttribute("target")).toBe(
      "_blank",
    );
  } finally {
    Object.assign(globalThis, previous);
    window.close();
  }
});

test("keeps each linked name separate from adjacent Chinese prose in lists and tables", async () => {
  const { window } = new JSDOM("<!doctype html><html><body></body></html>");
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  try {
    const { renderMarkdown } = await import("./markdown");
    const { mathParser } = await import("./markdown-math");
    const source = [
      "- 学习平台",
      "  - [甲课堂](https://example.org/a)、[乙学堂 Beta](https://example.org/b) 都提供试听。",
      "",
      "| 资源 | 用途 |",
      "| --- | --- |",
      "| [课程指南](https://example.org/guide#intro) | 选课 |",
    ].join("\n");
    const root = window.document.createElement("div");
    for (const math of [undefined, mathParser]) {
      root.innerHTML = renderMarkdown(source, "Copy", "Table", { math }, "session-one");
      expect(root.querySelector("li li")?.textContent).toBe("甲课堂、乙学堂 Beta 都提供试听。");
      const links = [...root.querySelectorAll<HTMLAnchorElement>("li li a, td a")];
      expect(links.map((link) => [link.textContent, link.href])).toEqual([
        ["甲课堂", "https://example.org/a"],
        ["乙学堂 Beta", "https://example.org/b"],
        ["课程指南", "https://example.org/guide#intro"],
      ]);
      for (const link of links) {
        expect(link.target).toBe("_blank");
        expect(link.rel).toBe("noopener noreferrer");
      }
    }
  } finally {
    Object.assign(globalThis, previous);
    window.close();
  }
});

test("renders CJK bold labels before adjacent text and preserves literal code and escapes", async () => {
  const { window } = new JSDOM("<!doctype html><html><body></body></html>");
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  try {
    const { renderMarkdown } = await import("./markdown");
    const { mathParser } = await import("./markdown-math");
    const tick = String.fromCharCode(96);
    const source = [
      "1. **站点：**沿路走，约 **10 分钟**。",
      "**准备：**15 克咖啡粉。",
      tick + "**站点：**沿路走" + tick,
      "\\*\\*站点：**沿路走",
    ].join("\n\n");
    for (const math of [undefined, mathParser]) {
      const root = window.document.createElement("div");
      root.innerHTML = renderMarkdown(source, "Copy", "Table", { math });
      expect([...root.querySelectorAll("strong")].map((node) => node.textContent)).toEqual([
        "站点：",
        "10 分钟",
        "准备：",
      ]);
      expect(root.querySelector("code")?.textContent).toBe("**站点：**沿路走");
    }
  } finally {
    Object.assign(globalThis, previous);
    window.close();
  }
});

test("marks open Mermaid fences in Markdown and math, including nested fences", async () => {
  const { window } = new JSDOM("<!doctype html><html><body></body></html>");
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  try {
    const { renderMarkdown } = await import("./markdown");
    const { mathParser } = await import("./markdown-math");
    const root = window.document.createElement("div");
    const tick = String.fromCharCode(96);
    const backticks = tick.repeat(4);
    const cases = [
      [backticks + "mermaid\nflowchart LR\n" + tick.repeat(3), true],
      [backticks + "mermaid\nflowchart LR\n" + backticks + tick, false],
      ["> ~~~mermaid\n> flowchart LR\n> ~~~ extra", true],
      ["> ~~~mermaid\n> flowchart LR\n> ~~~", false],
    ] as const;
    for (const math of [undefined, mathParser]) {
      for (const [source, open] of cases) {
        root.innerHTML = renderMarkdown(source, "Copy", "Table", { math });
        expect(root.querySelector("code.language-mermaid")?.hasAttribute("data-mermaid-open")).toBe(
          open,
        );
      }
    }
  } finally {
    Object.assign(globalThis, previous);
    window.close();
  }
});

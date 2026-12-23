import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import { trackLinkedLine } from "./linked-file-line";

test("measures wrapped linked lines across tokens and updates the marker after resizing", async () => {
  const window = new Window();
  vi.stubGlobal("document", window.document);
  const disconnect = vi.fn();
  let resize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  try {
    const container = document.createElement("div");
    container.innerHTML =
      '<pre><span class="linked-file-line" hidden></span><code>first\n<span>second</span> token\nthird</code></pre>';
    document.body.append(container);
    const pre = container.querySelector("pre")!;
    const marker = container.querySelector<HTMLElement>(".linked-file-line")!;
    const range = document.createRange();
    vi.spyOn(document, "createRange").mockReturnValue(range);
    const bounds = vi.spyOn(range, "getBoundingClientRect");
    bounds.mockReturnValue(new window.DOMRect(0, 75, 100, 54) as DOMRect);
    const stop = trackLinkedLine(pre, 2);
    expect(range.toString()).toBe("second token");
    expect(marker.hidden).toBe(false);
    expect(marker.style.top).toBe("72px");
    expect(marker.style.height).toBe("60px");
    bounds.mockReturnValue(new window.DOMRect(0, 35, 300, 14) as DOMRect);
    resize();
    expect(marker.style.top).toBe("32px");
    expect(marker.style.height).toBe("20px");
    stop?.();
    expect(disconnect).toHaveBeenCalledOnce();
    trackLinkedLine(pre, 4);
    expect(marker.hidden).toBe(true);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

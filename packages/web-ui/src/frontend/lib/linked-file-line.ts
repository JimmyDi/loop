// Highlighting can split one source line across several nested token spans.
const lineRange = (code: HTMLElement, line: number) => {
  const range = document.createRange();
  const walker = document.createTreeWalker(code, 4 /* SHOW_TEXT */);
  let remaining = line - 1;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    let offset = 0;
    while (remaining > 0) {
      const newline = text.indexOf("\n", offset);
      if (newline < 0) break;
      offset = newline + 1;
      remaining--;
    }
    if (remaining || offset === text.length) continue;
    if (!started) {
      range.setStart(node, offset);
      started = true;
    }
    const end = text.indexOf("\n", offset);
    range.setEnd(node, end < 0 ? text.length : Math.max(offset + 1, end));
    if (end >= 0) break;
  }
  return started ? range : undefined;
};

export const trackLinkedLine = (pre: HTMLPreElement, line: number, endLine = line) => {
  const container = pre.parentElement;
  const marker = pre.querySelector<HTMLElement>(".linked-file-line");
  const code = pre.querySelector("code");
  if (!container || !marker || !code) return;
  const range = lineRange(code, line);
  marker.hidden = !range;
  if (!range) return;
  if (endLine > line) {
    const last = lineRange(code, endLine);
    if (last) range.setEnd(last.endContainer, last.endOffset);
  }
  const measure = (center: boolean) => {
    const rect = range.getBoundingClientRect();
    const row = rect.height
      ? Math.round((rect.top - pre.getBoundingClientRect().top - 12) / 20)
      : line - 1;
    const top = 12 + row * 20;
    marker.style.top = top + "px";
    marker.style.height = Math.max(1, Math.round(rect.height / 20)) * 20 + "px";
    if (center) {
      container.scrollTop = Math.max(
        0,
        pre.offsetTop - container.offsetTop + top - container.clientHeight / 2 + 10,
      );
    }
  };
  measure(true);
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => measure(false));
  observer.observe(pre);
  return () => observer.disconnect();
};

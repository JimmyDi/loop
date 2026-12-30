import type { OcrLine } from "./ocr";

type Fragment = Pick<OcrLine, "text" | "bounds"> & { confidence?: number; rtl?: boolean };

// Compare whitespace with local type size, independent of scan resolution.
const gap = (items: Fragment[], axis: "x" | "y") => {
  const sorted = [...items].sort((a, b) => a.bounds[axis] - b.bounds[axis]);
  const size = axis === "x" ? "width" : "height";
  let edge = -Infinity,
    width = 0,
    index = 0;
  for (const [i, { bounds }] of sorted.entries()) {
    const distance = i ? bounds[axis] - edge : 0;
    if (distance > width) {
      width = distance;
      index = i;
    }
    edge = Math.max(edge, bounds[axis] + bounds[size]);
  }
  return { sorted, width, index };
};

const block = (items: Fragment[], rtl: boolean) => {
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity,
    confidence: number | undefined;
  const rows: Fragment[][] = [];
  for (const item of items) {
    const b = item.bounds;
    x = Math.min(x, b.x);
    y = Math.min(y, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
    if (item.confidence !== undefined) confidence = Math.min(confidence ?? 1, item.confidence);
    const row = rows.at(-1),
      first = row?.[0]?.bounds;
    if (first && row && first.y + first.height - b.y >= Math.min(first.height, b.height) / 2)
      row.push(item);
    else rows.push([item]);
  }
  const lines = rows.map((row) => {
    row.sort((a, b) => (a.bounds.x - b.bounds.x) * (rtl ? -1 : 1));
    let text = "",
      previous: Fragment | undefined;
    for (const item of row) {
      if (previous) {
        const a = previous.bounds,
          b = item.bounds;
        const distance = rtl ? a.x - b.x - b.width : b.x - a.x - a.width;
        if (
          distance > Math.min(a.height, b.height) / 4 &&
          !text.endsWith(" ") &&
          !item.text.startsWith(" ")
        )
          text += " ";
      }
      text += item.text;
      previous = item;
    }
    return text.trim();
  });
  return { lines, x, y, width: right - x, height: bottom - y, confidence };
};

export const pageBlocks = (items: Fragment[]) => {
  const blocks: ReturnType<typeof block>[] = [];
  const visit = (region: Fragment[], depth: number) => {
    if (!region.length) return;
    const heights = region.map((item) => item.bounds.height).sort((a, b) => a - b);
    const scale = heights[Math.floor(heights.length / 2)]!;
    const columns = gap(region, "x"),
      rows = gap(region, "y");
    const rtl = region.filter((item) => item.rtl).length > region.length / 2;
    // Separate paragraph bands before looking for gutters within each band.
    const cut = rows.width >= scale / 2 ? rows : columns.width >= scale / 2 ? columns : undefined;
    if (!cut || !cut.index || depth >= 32) {
      blocks.push(block(rows.sorted, rtl));
      return;
    }
    const parts = [cut.sorted.slice(0, cut.index), cut.sorted.slice(cut.index)];
    if (rtl && cut === columns) parts.reverse();
    for (const part of parts) visit(part, depth + 1);
  };
  visit(items, 0);
  return blocks;
};

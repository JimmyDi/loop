import type { Structure } from "./structure";
import { knowledgeLimits } from "./limits";

export const overlapStart = (text: string, end: number) => {
  const start = end - knowledgeLimits.overlapCharacters;
  const code = text.charCodeAt(start);
  return code >= 0xdc00 && code <= 0xdfff ? start - 1 : start;
};

const splitText = (text: string, first: number) => {
  const { passageCharacters } = knowledgeLimits;
  const parts = [];
  let offset = 0,
    line = first;
  while (offset < text.length) {
    let end = Math.min(offset + passageCharacters, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf("\n", end - 1);
      if (boundary > offset + passageCharacters / 2) end = boundary + 1;
    }
    if (end < text.length && text.charCodeAt(end) >= 0xdc00 && text.charCodeAt(end) <= 0xdfff)
      end--;
    const body = text.slice(offset, end);
    if (body.trim())
      parts.push({ body, line, last: line + (body.trimEnd().match(/\n/g)?.length ?? 0) });
    if (end === text.length) break;
    const next = overlapStart(text, end);
    line += text.slice(offset, next).match(/\n/g)?.length ?? 0;
    offset = next;
  }
  return parts;
};

// Pack whole blocks within a physical page. Only oversized groups need sliding windows.
export const splitDocument = (text: string, structure?: Structure) => {
  if (structure?.kind !== "page" || !structure.sections.length) return splitText(text, 1);
  const starts = new Set(structure.blocks?.map((block) => block.line));
  const pages = new Set(structure.sections.map((section) => section.line));
  const parts: ReturnType<typeof splitText> = [];
  let first = 1,
    offset = 0,
    line = 1,
    previous = 0,
    previousLine = 1;
  const flush = (end: number, nextLine: number) => {
    for (const part of splitText(text.slice(offset, end - 1), first)) parts.push(part);
    offset = end;
    first = nextLine;
  };
  const boundary = (next: number, pageEnd: boolean) => {
    const full = next - 1 - offset > knowledgeLimits.passageCharacters;
    // Keep the page heading with its first block, even for an oversized block.
    const headingOnly = pages.has(first) && previousLine === first + 1;
    if (full && previous > offset && !headingOnly) flush(previous, previousLine);
    if (pageEnd) flush(next, line);
    previous = next;
    previousLine = line;
  };
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
    line++;
    if (pages.has(line) || starts.has(line)) boundary(i + 1, pages.has(line));
  }
  boundary(text.length + 1, true);
  return parts;
};

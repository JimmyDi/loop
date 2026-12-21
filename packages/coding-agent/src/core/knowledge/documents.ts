import { knowledgeLimits } from "./limits";

export const splitDocument = (text: string) => {
  const { passageCharacters, overlapCharacters } = knowledgeLimits;
  const parts = [];
  let offset = 0,
    line = 1;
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
    let next = end - overlapCharacters;
    if (text.charCodeAt(next) >= 0xdc00 && text.charCodeAt(next) <= 0xdfff) next--;
    line += text.slice(offset, next).match(/\n/g)?.length ?? 0;
    offset = next;
  }
  return parts;
};

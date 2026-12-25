import type { KnowledgeCitation } from "@loop/coding-agent";

export const prefix = "#cite/knowledge/";
type Range = Pick<KnowledgeCitation, "start" | "end">;

export const mergeRanges = (ranges: Range[]) => {
  const result: Range[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = result.at(-1);
    if (last && range.start <= last.end + 1) last.end = Math.max(last.end, range.end);
    else result.push({ ...range });
  }
  return result;
};

export const parseCitation = (value: string) => {
  if (!value.startsWith(prefix)) return;
  const [documentId, unit, ...pairs] = value.slice(prefix.length).split("/");
  if (!documentId || (unit !== "line" && unit !== "paragraph") || !pairs.length || pairs.length % 2)
    return;
  const ranges: Range[] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const start = Number(pairs[i]),
      end = Number(pairs[i + 1]);
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 1 ||
      end < start ||
      String(start) !== pairs[i] ||
      String(end) !== pairs[i + 1]
    )
      return;
    ranges.push({ start, end });
  }
  return { documentId, unit, ranges: mergeRanges(ranges) };
};

export const citationHref = (documentId: string, unit: string, ranges: Range[]) =>
  prefix + [documentId, unit, ...mergeRanges(ranges).flatMap((r) => [r.start, r.end])].join("/");

// Only rewrite adjacent structured source links in prose. Leave literal examples alone.
export const compactSources = (text: string) => {
  if (!text.includes(prefix)) return text;
  let fence = "";
  return text
    .split("\n")
    .map((line) => {
      const marker = line.trimStart().match(/^(`{3,}|~{3,})/)?.[0];
      if (fence) {
        if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      if (!line.includes(prefix) || /^(?:    |\t)/.test(line)) return line;
      let cursor = 0,
        output = "";
      let group: ReturnType<typeof parseCitation>;
      const token = /(`+).*?\1|(?<![!\\])\[source\]\((#cite\/knowledge\/[^)\s]+)\)/g;
      for (const match of line.matchAll(token)) {
        const item = parseCitation(match[2] ?? "");
        if (!item) continue;
        const between = line.slice(cursor, match.index);
        if (
          group &&
          group.documentId === item.documentId &&
          group.unit === item.unit &&
          !between.trim()
        ) {
          group.ranges.push(...item.ranges);
        } else {
          if (group)
            output += "[source](" + citationHref(group.documentId, group.unit, group.ranges) + ")";
          output += between;
          group = item;
        }
        cursor = match.index + match[0].length;
      }
      if (!group) return line;
      return (
        output +
        "[source](" +
        citationHref(group.documentId, group.unit, group.ranges) +
        ")" +
        line.slice(cursor)
      );
    })
    .join("\n");
};

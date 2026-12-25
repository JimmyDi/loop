import { prefix, parseCitation, mergeRanges, citationHref } from "../../shared/citation-ranges";
import type { KnowledgeSource } from "../../shared/knowledge";
import { showLinkedTab } from "../state/panel-tabs-store";

export const hasCitation = (text: string) => text.includes(prefix);

const pageNumber = (starts: number[], line: number) => {
  let low = 0,
    high = starts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (starts[mid]! <= line) low = mid + 1;
    else high = mid;
  }
  return low;
};

const locations = (
  source: KnowledgeSource,
  citation: NonNullable<ReturnType<typeof parseCitation>>,
) => {
  const { pageStarts, lines } = source;
  return citation.ranges.map(({ start: line, end: endLine }) => {
    const pdfRange =
      citation.unit === "line" && pageStarts?.length && lines && endLine <= lines
        ? { first: pageNumber(pageStarts, line), last: pageNumber(pageStarts, endLine) }
        : undefined;
    return { line, endLine, pdfRange };
  });
};

export const decorateCitations = (
  root: HTMLElement,
  sources: KnowledgeSource[],
  formatRange: (start: number, end: number) => string,
) => {
  const documents = new Map(sources.map((source) => [source.id, source]));
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[data-citation]")) {
    const citation = parseCitation(anchor.dataset.citation!);
    if (!citation || anchor.closest("pre,code")) continue;
    const source = documents.get(citation.documentId);
    if (!source) continue;
    let previous = anchor.previousSibling;
    while (previous?.nodeType === 3 && !previous.textContent?.trim())
      previous = previous.previousSibling;
    const prior =
      previous?.nodeType === 1 && (previous as Element).matches("button.knowledge-citation")
        ? (previous as HTMLButtonElement)
        : undefined;
    const other = parseCitation(prior?.dataset.citation ?? "");
    if (prior && other?.documentId === citation.documentId && other.unit === citation.unit) {
      citation.ranges = mergeRanges([...other.ranges, ...citation.ranges]);
      while (anchor.previousSibling && anchor.previousSibling !== prior)
        anchor.previousSibling.remove();
      prior.remove();
    }
    const value = citationHref(citation.documentId, citation.unit, citation.ranges);
    const ranges = locations(source, citation);
    const pages = mergeRanges(
      ranges.flatMap(({ pdfRange: r }) => (r ? [{ start: r.first, end: r.last }] : [])),
    );
    const page = pages
      .map(({ start, end }) => (start === end ? "P" + start : "P" + start + "–" + end))
      .join(", ");
    const label = [page, ranges.map((r) => formatRange(r.line, r.endLine)).join(", ")]
      .filter(Boolean)
      .join(" · ");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "knowledge-citation";
    button.dataset.citation = value;
    button.dataset.range = label;
    button.setAttribute("aria-label", source.name + " " + label);
    const name = document.createElement("span");
    name.textContent = source.name;
    button.append(name);
    if (page) {
      const badge = document.createElement("span");
      badge.className = "citation-page";
      badge.textContent = " · " + page;
      button.append(badge);
    }
    anchor.replaceWith(button);
  }
};

export const openCitation = (
  session: string,
  button: HTMLButtonElement,
  sources: KnowledgeSource[],
) => {
  const citation = parseCitation(button.dataset.citation ?? "");
  if (!citation) return;
  const source = sources.find(({ id }) => id === citation.documentId);
  if (!source) return;
  const evidence = locations(source, citation).map((r) => ({
    ...r,
    pdfRange: source.originalPdf ? r.pdfRange : undefined,
  }));
  showLinkedTab(session, {
    id: "knowledge:" + source.id,
    title: source.name,
    content: {
      kind: "linked-file",
      knowledge: true,
      ...evidence[0]!,
      evidence: evidence.length > 1 ? evidence : undefined,
      path: source.name,
      link: source.id,
      jump: crypto.randomUUID(),
    },
  });
};

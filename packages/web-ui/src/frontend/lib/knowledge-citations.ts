import type { KnowledgeCitation } from "@loop/coding-agent";
import type { KnowledgeSource } from "../../shared/knowledge";
import { showLinkedTab } from "../state/panel-tabs-store";

const prefix = "#cite/knowledge/";

export const hasCitation = (text: string) => text.includes(prefix);

export const parseCitation = (value: string): KnowledgeCitation | undefined => {
  if (!value.startsWith(prefix)) return;
  const fields = value.slice(prefix.length).split("/");
  const [documentId, unit, first, last] = fields;
  if (fields.length !== 4 || !documentId || (unit !== "line" && unit !== "paragraph")) return;
  const start = Number(first);
  const end = Number(last);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 1 ||
    end < start ||
    String(start) !== first ||
    String(end) !== last
  )
    return;
  return { documentId, unit, start, end };
};

export const decorateCitations = (
  root: HTMLElement,
  sources: KnowledgeSource[],
  formatRange: (start: number, end: number) => string,
) => {
  const documents = new Map(sources.map((source) => [source.id, source]));
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[data-citation]")) {
    const value = anchor.dataset.citation!;
    const citation = parseCitation(value);
    if (!citation || anchor.closest("pre,code")) continue;
    const source = documents.get(citation.documentId);
    if (!source) continue;
    const label = formatRange(citation.start, citation.end);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "knowledge-citation";
    button.dataset.citation = value;
    button.dataset.range = label;
    button.setAttribute("aria-label", source.name + " " + label);
    const name = document.createElement("span");
    name.textContent = source.name;
    button.append(name);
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
  showLinkedTab(session, {
    id: "knowledge:" + source.id,
    title: source.name,
    content: {
      kind: "linked-file",
      knowledge: true,
      path: source.name,
      link: source.id,
      line: citation.start,
      endLine: citation.end,
      jump: crypto.randomUUID(),
    },
  });
};

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Marked, Parser, TextRenderer } from "marked";
import type { Token } from "marked";
import type { Plugin } from "vite";

import { publicReleaseCatalog, readReleaseCatalog } from "../../scripts/release-content/catalog.ts";
import type { ReleaseContent } from "../../scripts/release-content/types.ts";
import summaries from "../content/docs/summaries.json" with { type: "json" };

const authoredSummaries = new Map(
  Object.entries(summaries).map(([version, pages]) => [version, new Map(Object.entries(pages))]),
);

const escape = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

export const documentationSummary = (markdown: string, title: string): string => {
  const parser = new Parser();
  const renderer = new TextRenderer();
  renderer.html = () => "";
  renderer.image = () => " ";
  renderer.br = () => " ";
  const inlineText = ({ tokens }: { tokens: Token[] }) => parser.parseInline(tokens, renderer);
  renderer.strong = inlineText;
  renderer.em = inlineText;
  renderer.del = inlineText;
  renderer.link = inlineText;
  let summary = title;
  for (const paragraph of new Marked().lexer(markdown)) {
    if (paragraph.type !== "paragraph" || !("tokens" in paragraph) || !paragraph.tokens) continue;
    const text = parser.parseInline(paragraph.tokens, renderer).replace(/\s+/g, " ").trim();
    if (Array.from(text).length >= 40) {
      summary = text;
      break;
    }
  }
  const characters = Array.from(summary);
  const limit = 150;
  if (characters.length <= limit) return summary;
  const excerpt = characters.slice(0, limit - 1).join("");
  const lastSpace = excerpt.lastIndexOf(" ");
  const end =
    lastSpace > 0 && characters[limit - 1] !== " " ? excerpt.slice(0, lastSpace) : excerpt;
  return end.trimEnd() + "…";
};

export const renderContent = (markdown: string, source: string, release: ReleaseContent) => {
  const headings: { id: string; title: string }[] = [];
  const parser = new Marked();
  const counts = new Map<string, number>();
  parser.use({
    renderer: {
      html: () => "",
      image: () => "",
      heading({ depth, text, tokens }) {
        const base = text
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, "-")
          .replace(/^-|-$/g, "");
        const count = counts.get(base) ?? 0;
        counts.set(base, count + 1);
        const id = base + (count ? "-" + count : "");
        if (depth === 2 || depth === 3) headings.push({ id, title: text });
        return (
          "<h" +
          depth +
          ' id="' +
          escape(id) +
          '">' +
          this.parser.parseInline(tokens) +
          "</h" +
          depth +
          ">"
        );
      },
      link({ href, tokens }) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:/i.test(href)) {
          return this.parser.parseInline(tokens);
        }
        if (href.startsWith("//") || href.startsWith("/")) return this.parser.parseInline(tokens);
        let url = href;
        if (!/^(https?:|#)/.test(href)) {
          const [path, hash] = href.split("#");
          const segments = source.split("/").slice(0, -1);
          for (const part of path.split("/")) {
            if (part === "..") segments.pop();
            else if (part !== "." && part) segments.push(part);
          }
          const target = segments.join("/");
          const page = release.pages.find((entry) => entry.source === target);
          url = page
            ? "docs/" + page.slug + "/" + (hash ? "#" + hash : "")
            : "https://github.com/JimmyDi/loop/blob/v" +
              release.version +
              "/" +
              target +
              (hash ? "#" + hash : "");
        }
        if (!/^(https?:|#|docs\/)/.test(url)) return this.parser.parseInline(tokens);
        return '<a href="' + escape(url) + '">' + this.parser.parseInline(tokens) + "</a>";
      },
    },
  });
  return { html: parser.parse(markdown, { async: false }), headings };
};

export const contentPlugin = (): Plugin => ({
  name: "released-documentation",
  resolveId(id) {
    if (["virtual:release-content", "virtual:docs-search"].includes(id)) return "\0" + id;
  },
  async load(id) {
    if (!["\0virtual:release-content", "\0virtual:docs-search"].includes(id)) return;
    const root = resolve(import.meta.dirname, "../..");
    const confirmed = process.env.LOOP_PUBLISHED_VERSIONS;
    if (process.env.CI && !confirmed) throw new Error("CI needs npm-confirmed published versions.");
    const published = JSON.parse(
      confirmed ?? (await readFile(resolve(root, "releases/published.json"), "utf8")),
    );
    const snapshots = await readReleaseCatalog(root);
    const history = JSON.parse(
      await readFile(resolve(root, "releases/history.json"), "utf8"),
    ) as ReleaseContent[];
    const releases = publicReleaseCatalog(
      [
        ...snapshots,
        ...history
          .filter((entry) => !snapshots.some((snapshot) => snapshot.version === entry.version))
          .map((entry) => ({ ...entry, pages: [] })),
      ],
      published,
    );
    if (!releases[0]?.pages.length)
      throw new Error("Latest npm release needs a documentation snapshot before deployment.");
    if (id === "\0virtual:docs-search") {
      const search = Object.fromEntries(
        releases.map((release) => [
          release.version,
          Object.fromEntries(
            release.pages.map((page) => [
              page.slug,
              page.markdown.replace(/[^\p{L}\p{N} ]/gu, " ").toLowerCase(),
            ]),
          ),
        ]),
      );
      return "export default " + JSON.stringify(search).replaceAll("<", "\\u003c") + ";";
    }
    const data = releases.map((release) => ({
      version: release.version,
      date: release.date,
      title: release.title,
      summary: release.summary,
      ...renderContent(release.notes, "CHANGELOG.md", release),
      pages: release.pages.map((page) => ({
        slug: page.slug,
        title: page.title,
        group: page.group,
        summary:
          authoredSummaries.get(release.version)?.get(page.slug) ??
          documentationSummary(page.markdown, page.title),
        lang: "en",
        ...renderContent(page.markdown, page.source, release),
      })),
    }));
    // Full articles are already in the static page; browsers need only navigation/search data.
    if (
      this.environment.config.command === "build" &&
      this.environment.config.consumer === "client"
    ) {
      for (const release of data) {
        release.html = "";
        for (const page of release.pages) page.html = "";
      }
    }
    return "export default " + JSON.stringify(data).replaceAll("<", "\u003c") + ";";
  },
});

import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import releases from "virtual:release-content";

import summaries from "../content/docs/summaries.json" with { type: "json" };
import { routeHead } from "../scripts/blog-head.mjs";
import { contentRoutes, normalizeRoute, resolveContentRoute } from "./content-routes";
import { pageMetadata, updatePageMetadata } from "./page-metadata";
import { translations } from "./translations";

test("latest docs resolve to a published snapshot and nested routes retain their slug", () => {
  expect(normalizeRoute("/loop/docs/web/voice/index.html")).toBe("docs/web/voice/");
  expect(resolveContentRoute("docs/").release?.version).toBe(releases[0].version);
  expect(resolveContentRoute("docs/web/voice/").page?.title).toBeTruthy();
  expect(resolveContentRoute("docs/0.3.1/").page).toBeUndefined();
  expect(contentRoutes().filter((route) => route.startsWith("docs/"))).not.toContain("docs/0.3.1/");
  expect(releases.slice(1).every((release) => release.pages.length === 0)).toBe(true);
  expect(contentRoutes()).toContain("changelog/0.3.1/");
  expect(contentRoutes()).not.toContain("changelog/Unreleased/");
});

test("keeps full-text search out of route data and loads it separately", async () => {
  for (const release of releases) {
    for (const page of release.pages) expect(page).not.toHaveProperty("search");
  }
  const { default: search } = await import("virtual:docs-search");
  expect(Object.keys(search[releases[0].version])).toHaveLength(releases[0].pages.length);
  expect(search[releases[0].version]["web/voice"]).toContain("voice");
});

test("published documentation uses only authored summaries regardless of site language", () => {
  const release = releases[0];
  const entry = Object.entries(summaries).find(([version]) => version === release.version);
  const authored = new Map(Object.entries(entry?.[1] ?? {}));
  for (const { slug, summary } of release.pages) {
    const path = "docs/" + slug + "/";
    const metadata = pageMetadata(path, "zh");
    expect(metadata).toEqual(pageMetadata(path, "en"));
    expect(metadata.lang).toBe("en");
    expect(metadata.description, slug).toBe(summary);
    if (authored.has(slug)) expect(summary, slug).toBe(authored.get(slug));
    expect(metadata.description).toBe(metadata.socialDescription);
  }
  expect(pageMetadata("docs/", "zh")).toEqual(pageMetadata("docs/getting-started/", "zh"));
});

test("the latest published snapshot resolves a unique valid summary for every page", () => {
  const latest = releases[0];
  const copy = latest.pages.map((page) => page.summary);
  expect(new Set(copy).size).toBe(copy.length);
  for (const { slug, summary } of latest.pages) {
    expect(summary, slug).toMatch(/^[A-Z].{38,148}\.$/);
  }
});

test("the 0.10.0 snapshot has a unique authored summary for every page", async () => {
  const version = "0.10.0";
  const snapshot = JSON.parse(await readFile("../releases/" + version + ".json", "utf8")) as {
    pages: { slug: string }[];
  };
  const entries = summaries[version];
  expect(new Set(Object.keys(entries))).toEqual(new Set(snapshot.pages.map((page) => page.slug)));
  const copy = Object.values(entries);
  expect(new Set(copy).size).toBe(copy.length);
  for (const [slug, summary] of Object.entries(entries)) {
    expect(summary, slug).toMatch(/^[A-Z].{38,148}\.$/);
  }
});

test("updates the document language on entering and leaving docs", () => {
  const head = document.head.innerHTML;
  const lang = document.documentElement.lang;
  try {
    document.head.innerHTML = '<meta name="description"><meta property="og:description">';
    const path = "docs/web/voice/";
    updatePageMetadata(path, "zh");
    expect(document.documentElement.lang).toBe("en");
    expect(document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content).toBe(
      pageMetadata(path, "en").description,
    );
    updatePageMetadata("", "zh");
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content).toBe(
      translations.zh.description,
    );
  } finally {
    document.head.innerHTML = head;
    document.documentElement.lang = lang;
  }
});

test("uses the Getting Started canonical URL for the docs landing page", () => {
  const origin = "https://example.com";
  const template = "<head><title>Home</title></head>";
  const metadata = { ...pageMetadata("docs/", "zh"), title: "Docs $$ and $&" };
  const html = routeHead(template, "docs/", metadata, [], origin, "/loop/");
  const prerendered = new DOMParser().parseFromString(html, "text/html");
  const canonical = 'link[rel="canonical"]';
  const socialUrl = 'meta[property="og:url"]';
  const expected = origin + "/loop/docs/getting-started/";
  expect(prerendered.querySelector(canonical)?.getAttribute("href")).toBe(expected);
  expect(prerendered.querySelector(socialUrl)?.getAttribute("content")).toBe(expected);
  expect(prerendered.title).toBe(metadata.title);

  const head = document.head.innerHTML;
  const lang = document.documentElement.lang;
  try {
    document.head.innerHTML =
      '<link rel="canonical" href="https://example.com/"><meta property="og:url">';
    updatePageMetadata("docs/", "zh");
    expect(document.querySelector(canonical)?.getAttribute("href")).toBe(
      origin + "/docs/getting-started/",
    );
    expect(document.querySelector(socialUrl)?.getAttribute("content")).toBe(
      origin + "/docs/getting-started/",
    );
  } finally {
    document.head.innerHTML = head;
    document.documentElement.lang = lang;
  }
});

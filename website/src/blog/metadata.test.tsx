import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import posts from "virtual:blog-content";
import releases from "virtual:release-content";

import { pageMetadata, updatePageMetadata } from "../page-metadata";
import { App } from "../App";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { metadata as prerenderMetadata } from "../prerender";
import { publicOrigin, routeHead } from "../../scripts/blog-head.mjs";

vi.mock("virtual:blog-content", () => ({
  default: ["test-article", "another-article"].map((slug) => {
    const article = (language: "zh" | "en") => ({
      slug,
      language,
      title: (language === "zh" ? "测试文章 " : "Test article ") + slug,
      summary: language === "zh" ? "测试摘要" : "Synthetic summary",
      author: "Loop",
      category: "engineering" as const,
      publishedAt: "2026-01-01",
      readingMinutes: 1,
      html:
        language === "zh"
          ? '<h2 id="section">测试章节</h2><p>测试正文</p>'
          : '<h2 id="section">Test section</h2><p>Synthetic body</p>',
      headings: [{ id: "section", title: language === "zh" ? "测试章节" : "Test section" }],
    });
    return { slug, zh: article("zh"), en: article("en") };
  }),
}));

afterEach(() => {
  cleanup();
  document.head.innerHTML = "";
});

it("updates article metadata by language and removes article fields on leaving", () => {
  document.head.innerHTML =
    '<meta name="description"><meta property="og:title"><meta property="og:type"><meta property="og:description"><meta property="og:locale"><link rel="canonical" href="https://example.com/blog/">';
  const route = "blog/" + posts[0].slug + "/";
  updatePageMetadata(route, "en");
  expect(document.title).toBe(posts[0].en.title + " · Loop");
  expect(document.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
    posts[0].en.summary,
  );
  expect(JSON.parse(document.getElementById("blog-structured-data")!.textContent!).inLanguage).toBe(
    "en",
  );
  const socialLocale = document.querySelector<HTMLMetaElement>('meta[property="og:locale"]');
  expect(socialLocale?.content).toBe("en_US");
  updatePageMetadata("blog/", "zh");
  expect(socialLocale?.content).toBe("zh_CN");
  expect(document.querySelector('meta[property="article:published_time"]')).toBeNull();
  expect(document.getElementById("blog-structured-data")).toBeNull();
});

it("writes static route metadata with deployment base and excludes preview origins", () => {
  const template =
    '<head><title>Home</title><meta name="description" content="Home"><meta property="og:type" content="website"></head>';
  const route = "blog/" + posts[0].slug + "/";
  const html = routeHead(
    template,
    route,
    pageMetadata(route, "zh"),
    posts,
    publicOrigin("https://example.com"),
    "/loop/",
  );
  expect(html).toContain('href="https://example.com/loop/' + route + '"');
  expect(html).toContain('"@type":"BlogPosting"');
  expect(() => publicOrigin("https://localhost")).toThrow();
  expect(
    routeHead(template, route, pageMetadata(route, "zh"), posts, undefined, "/"),
  ).not.toContain('rel="canonical"');
});

it("uses a blog missing page for unknown slugs", () => {
  const view = render(
    <LanguageProvider initialLanguage="en">
      <App path="blog/missing/" />
    </LanguageProvider>,
  );
  expect(view.container.textContent).toContain("Article not found");
  expect(view.container.textContent).not.toContain("From idea,");
});

it.each(["zh", "en"] as const)(
  "emits self-canonical, language alternates and social image for %s",
  (locale) => {
    const route = (locale === "en" ? "en/" : "") + "blog/" + posts[0].slug + "/";
    const html = routeHead(
      "<head></head>",
      route,
      pageMetadata(route, locale),
      posts,
      "https://example.com",
      "/loop/",
    );
    const document = new DOMParser().parseFromString(html, "text/html");
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://example.com/loop/" + route,
    );
    expect(document.querySelector('link[hreflang="en"]')?.getAttribute("href")).toBe(
      "https://example.com/loop/en/blog/" + posts[0].slug + "/",
    );
    expect(document.querySelector('link[hreflang="zh-CN"]')?.getAttribute("href")).toBe(
      "https://example.com/loop/blog/" + posts[0].slug + "/",
    );
    expect(document.querySelector('meta[property="og:image"]')?.getAttribute("content")).toBe(
      "https://example.com/loop/social-preview.png",
    );
    expect(document.querySelector('meta[property="og:site_name"]')?.getAttribute("content")).toBe(
      "Loop",
    );
    expect(document.querySelector('meta[property="og:locale"]')?.getAttribute("content")).toBe(
      locale === "zh" ? "zh_CN" : "en_US",
    );
    expect(document.getElementById("homepage-structured-data")).toBeNull();
    expect(
      JSON.parse(document.getElementById("blog-structured-data")!.textContent!).inLanguage,
    ).toBe(locale === "zh" ? "zh-CN" : "en");
  },
);

it("links the homepage entities to a published release and deployment base", () => {
  const metadata = prerenderMetadata("", "zh");
  const origin = "https://example.com";
  const base = "/loop/";
  const html = routeHead("<head></head>", "", metadata, [], origin, base);
  const document = new DOMParser().parseFromString(html, "text/html");
  const script = document.getElementById("homepage-structured-data");
  const data = JSON.parse(script?.textContent ?? "{}");
  const url = origin + base;
  expect(data["@context"]).toBe("https://schema.org");
  expect(data["@graph"]).toMatchObject([
    { "@type": "WebSite", url, publisher: { "@id": url + "#organization" } },
    { "@type": "Organization", logo: url + "brand/loop-mark-dark.svg" },
    { "@type": "SoftwareApplication", softwareVersion: releases[0].version },
    { "@type": "SoftwareSourceCode", programmingLanguage: "TypeScript" },
  ]);
  expect(routeHead("<head></head>", "", metadata, [], undefined, base)).not.toContain(
    "homepage-structured-data",
  );
});

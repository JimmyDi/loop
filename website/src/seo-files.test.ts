import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import releases from "virtual:release-content";

import { routeHead } from "../scripts/blog-head.mjs";
import { buildIndexNowPayload, extractSitemapUrls, submitIndexNow } from "../scripts/indexnow.mjs";
import {
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  normalizeIndexNowKey,
} from "../scripts/seo-files.mjs";
import { metadata as prerenderMetadata } from "./prerender";

const samplePosts = [
  {
    slug: "browser-use",
    zh: {
      slug: "browser-use",
      language: "zh" as const,
      title: "浏览器工具",
      summary: "中文摘要",
      author: "Di",
      category: "engineering" as const,
      publishedAt: "2026-12-09",
      readingMinutes: 6,
      html: "",
      headings: [],
    },
    en: {
      slug: "browser-use",
      language: "en" as const,
      title: "How the browser tool works",
      summary: "How Loop turns page interaction into approvable actions.",
      author: "Di",
      category: "engineering" as const,
      publishedAt: "2026-12-09",
      updatedAt: "2026-12-12",
      readingMinutes: 7,
      html: "",
      headings: [],
    },
  },
];

test("builds robots.txt allowing OpenAI search bots and referencing sitemap.xml", () => {
  const robots = buildRobotsTxt("https://codewithloop.com", "/");
  expect(robots).toContain("User-agent: OAI-SearchBot\nAllow: /");
  expect(robots).toContain("User-agent: ChatGPT-User\nAllow: /");
  expect(robots).toContain("User-agent: *\nAllow: /");
  expect(robots).toContain("Sitemap: https://codewithloop.com/sitemap.xml");
});

test("builds sitemap.xml with deterministic lastmod dates per route kind", () => {
  const latest = releases[0];
  const xml = buildSitemapXml(
    ["", "docs/getting-started/", "blog/browser-use/", "en/blog/browser-use/", "changelog/0.10.0/"],
    "https://codewithloop.com",
    "/",
    releases,
    samplePosts,
  );
  expect(xml).toContain(`<loc>https://codewithloop.com/</loc><lastmod>${latest.date}</lastmod>`);
  expect(xml).toContain(
    `<loc>https://codewithloop.com/docs/getting-started/</loc><lastmod>${latest.date}</lastmod>`,
  );
  expect(xml).toContain(
    "<loc>https://codewithloop.com/blog/browser-use/</loc><lastmod>2026-12-09</lastmod>",
  );
  expect(xml).toContain(
    "<loc>https://codewithloop.com/en/blog/browser-use/</loc><lastmod>2026-12-12</lastmod>",
  );
  const v010 = releases.find((r) => r.version === "0.10.0");
  expect(xml).toContain(
    `<loc>https://codewithloop.com/changelog/0.10.0/</loc><lastmod>${v010?.date}</lastmod>`,
  );
  expect(extractSitemapUrls(xml)).toHaveLength(5);
});

test("builds llms.txt from the latest published release and English blog posts", () => {
  const latest = releases[0];
  const llms = buildLlmsTxt("https://codewithloop.com", "/", releases, samplePosts);
  expect(llms).toContain("# Loop");
  expect(llms).toContain("Apache 2.0");
  expect(llms).toContain(`## Documentation (v${latest.version})`);
  expect(llms).toContain(
    "[How the browser tool works](https://codewithloop.com/en/blog/browser-use/): How Loop turns page interaction into approvable actions.",
  );
  expect(llms).toContain("https://codewithloop.com/docs/getting-started/");
  expect(llms).toContain("https://github.com/JimmyDi/loop");
  expect(llms).toContain("https://www.npmjs.com/package/@loop-harness/loop");
});

test("emits TechArticle JSON-LD for documentation routes", () => {
  const meta = prerenderMetadata("docs/coding-agent/codemode/", "en");
  const html = routeHead(
    "<head><title>Home</title></head>",
    "docs/coding-agent/codemode/",
    meta,
    [],
    "https://codewithloop.com",
    "/",
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  const script = doc.getElementById("docs-structured-data");
  expect(script).not.toBeNull();
  const data = JSON.parse(script!.textContent ?? "{}");
  expect(data["@type"]).toBe("TechArticle");
  expect(data.headline).toBe(meta.title);
  expect(data.description).toBe(meta.description);
  expect(data.version).toBe(releases[0].version);
  expect(data.about).toEqual({ "@id": "https://codewithloop.com/#software" });
});

test("validates IndexNow keys and submits sitemap URLs when configured", async () => {
  expect(normalizeIndexNowKey(undefined)).toBeUndefined();
  expect(normalizeIndexNowKey("   ")).toBeUndefined();
  expect(normalizeIndexNowKey("test-key-00000000")).toBe("test-key-00000000");
  expect(() => normalizeIndexNowKey("short")).toThrow();
  expect(() => normalizeIndexNowKey("invalid key!")).toThrow();

  const dir = await mkdtemp(join(tmpdir(), "loop-indexnow-"));
  const sitemapPath = join(dir, "sitemap.xml");
  try {
    await writeFile(
      sitemapPath,
      '<?xml version="1.0"?><urlset><url><loc>https://codewithloop.com/</loc></url></urlset>',
    );
    const skipped = await submitIndexNow({
      origin: "https://codewithloop.com",
      key: "",
      sitemapPath,
    });
    expect(skipped).toEqual({ skipped: true, reason: "INDEXNOW_KEY is not configured." });

    const fetchMock = vi.fn(async () => new Response("", { status: 200 }));
    const syntheticKey = "test-key-00000000";
    const res = await submitIndexNow({
      origin: "https://codewithloop.com",
      key: syntheticKey,
      sitemapPath,
      fetchImpl: fetchMock,
    });
    expect(res).toEqual({ skipped: false, status: 200, ok: true, submitted: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual(
      buildIndexNowPayload("https://codewithloop.com", "/", syntheticKey, [
        "https://codewithloop.com/",
      ]),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

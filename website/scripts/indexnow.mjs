import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { publicOrigin } from "./blog-head.mjs";
import { normalizeIndexNowKey } from "./seo-files.mjs";

export const extractSitemapUrls = (xml) => {
  const urls = [];
  for (const match of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    urls.push(match[1].replaceAll("&amp;", "&").trim());
  }
  return urls;
};

export const buildIndexNowPayload = (origin, base, key, urlList) => ({
  host: new URL(origin).host,
  key,
  keyLocation: new URL(base + key + ".txt", origin).href,
  urlList,
});

export const submitIndexNow = async ({
  origin,
  base = "/",
  key,
  sitemapPath,
  endpoint = "https://api.indexnow.org/indexnow",
  fetchImpl = fetch,
}) => {
  const validatedOrigin = publicOrigin(origin);
  if (!validatedOrigin) throw new Error("WEBSITE_ORIGIN is required to submit IndexNow URLs.");
  const validatedKey = normalizeIndexNowKey(key);
  if (!validatedKey) return { skipped: true, reason: "INDEXNOW_KEY is not configured." };

  const xml = await readFile(sitemapPath, "utf8");
  const urlList = extractSitemapUrls(xml);
  if (!urlList.length) return { skipped: true, reason: "No URLs found in sitemap.xml." };

  const payload = buildIndexNowPayload(validatedOrigin, base, validatedKey, urlList);
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
  });
  return {
    skipped: false,
    status: response.status,
    ok: response.ok,
    submitted: urlList.length,
  };
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const origin = process.env.WEBSITE_ORIGIN ?? "https://codewithloop.com";
  const base = process.env.WEBSITE_BASE ?? "/";
  const key = process.env.INDEXNOW_KEY;
  const sitemapPath = resolve(process.argv[2] ?? "dist/sitemap.xml");
  try {
    const result = await submitIndexNow({ origin, base, key, sitemapPath });
    if (result.skipped) {
      console.log("IndexNow skipped:", result.reason);
    } else if (result.ok) {
      console.log(`IndexNow submitted ${result.submitted} URLs (HTTP ${result.status}).`);
    } else {
      console.warn(`IndexNow returned HTTP ${result.status} for ${result.submitted} URLs.`);
    }
  } catch (error) {
    console.warn(
      "IndexNow submission failed (non-fatal):",
      error instanceof Error ? error.message : String(error),
    );
  }
}

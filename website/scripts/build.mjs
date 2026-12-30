import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";

import { resolveDesktopDownloads } from "../src/desktop-download.ts";
import { publicOrigin, routeHead } from "./blog-head.mjs";
import { inlineHomepageStyles } from "./homepage-styles.mjs";
import {
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  normalizeIndexNowKey,
} from "./seo-files.mjs";

const args = process.argv.slice(2);
const baseArgument = args.find((argument) => argument.startsWith("--base="));
const baseIndex = args.indexOf("--base");
const base = baseArgument?.slice(7) ?? (baseIndex >= 0 ? args[baseIndex + 1] : "/");
const origin = publicOrigin(process.env.WEBSITE_ORIGIN);
if (origin && (base === "./" || !base.startsWith("/") || !base.endsWith("/"))) {
  throw new Error("Public SEO builds require an explicit root-relative --base ending in /.");
}
const serverOutput = ".prerender";
const define = { __DESKTOP_DOWNLOADS__: JSON.stringify(await resolveDesktopDownloads()) };

try {
  await build({ base, define });
  await copyFile(
    new URL("../../docs/assets/readme/social-preview.png", import.meta.url),
    "dist/social-preview.png",
  );
  await build({
    base,
    define,
    build: {
      ssr: "src/prerender.tsx",
      outDir: serverOutput,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: "blog-content", test: /virtual:blog-content/ },
              { name: "release-content", test: /virtual:release-content/ },
            ],
          },
        },
      },
    },
  });
  const { render, languageBootstrap, routes, metadata, blogPosts, publishedReleases } =
    await import(pathToFileURL(resolve(serverOutput, "prerender.js")).href);
  const path = "dist/index.html";
  const html = await readFile(path, "utf8");
  const homepage = await inlineHomepageStyles(html, new URL("../dist/", import.meta.url), base);
  const canonicalRoutes = new Set();
  for (const route of routes()) {
    const language = route.startsWith("en/blog/") ? "en" : "zh";
    const pageMetadata = metadata(route, language);
    canonicalRoutes.add(pageMetadata.canonicalRoute);
    const depth = route.split("/").filter(Boolean).length;
    const relativeBase = "../".repeat(depth) || "./";
    const routeBase = base === "./" ? relativeBase : base;
    const target = "dist/" + route + "index.html";
    await mkdir(dirname(target), { recursive: true });
    await writeFile(
      target,
      routeHead(route ? html : homepage, route, pageMetadata, blogPosts, origin, base)
        .replace('<html lang="zh-CN">', '<html lang="' + pageMetadata.lang + '">')
        .replace("<head>", '<head><base href="' + routeBase + '">')
        .replace(
          "<!--language-guard-->",
          "<style>html[data-language-pending] #root{visibility:hidden}</style><script>" +
            (route ? "" : "if(!/^zh(?:-|$)/i.test(navigator.languages[0] || navigator.language))") +
            'document.documentElement.dataset.languagePending="true";</script>',
        )
        .replace('<div id="root">', '<div id="root" data-rendered-language="' + language + '">')
        .replace("<!--app-html-->", () => render(routeBase, language, route))
        .replace(
          "<!--language-bootstrap-->",
          () =>
            `<template id="initial-english">${render(routeBase, "en", route)}</template><script>${languageBootstrap(route)}</script>`,
        ),
    );
  }
  const notFound = "blog/not-found/";
  await writeFile(
    "dist/404.html",
    routeHead(html, notFound, metadata(notFound, "zh"), [], undefined, base)
      .replace(
        "<head>",
        '<head><base href="' +
          (base === "./" ? "/" : base) +
          '"><meta name="robots" content="noindex">',
      )
      .replace('<div id="root">', '<div id="root" data-route="blog/not-found/">')
      .replace("<!--app-html-->", () => render(base === "./" ? "/" : base, "zh", notFound))
      .replace(
        "<!--language-bootstrap-->",
        () =>
          '<template id="initial-english">' +
          render(base === "./" ? "/" : base, "en", notFound) +
          "</template><script>" +
          languageBootstrap(notFound) +
          "</script>",
      ),
  );

  if (origin && base !== "./") {
    await writeFile("dist/robots.txt", buildRobotsTxt(origin, base));
    await writeFile(
      "dist/sitemap.xml",
      buildSitemapXml(canonicalRoutes, origin, base, publishedReleases, blogPosts),
    );
    await writeFile("dist/llms.txt", buildLlmsTxt(origin, base, publishedReleases, blogPosts));
    const indexNowKey = normalizeIndexNowKey(process.env.INDEXNOW_KEY);
    if (indexNowKey) {
      await writeFile("dist/" + indexNowKey + ".txt", indexNowKey + "\n");
    }
  }
} finally {
  await rm(serverOutput, { recursive: true, force: true });
}

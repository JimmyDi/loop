import { renderToString } from "react-dom/server";
import releases from "virtual:release-content";

import { blogLanguage } from "./blog/blog-location";
import { App } from "./App";
import { setPrerenderAssetBase } from "./assets";
import { LanguageProvider } from "./i18n/LanguageProvider";
import { initializeLanguage } from "./i18n/initializeLanguage";
import { browserLanguage } from "./i18n/language";
import type { Language } from "./translations";
import { pageMetadata } from "./page-metadata";
import { contentRoutes } from "./content-routes";

export const render = (
  base = import.meta.env.BASE_URL,
  language: Language = "zh",
  path = "",
): string => {
  setPrerenderAssetBase(base);
  return renderToString(
    <LanguageProvider initialLanguage={language}>
      <App path={path} />
    </LanguageProvider>,
  );
};

export const routes = contentRoutes;
export const metadata = (path: string, language: Language) => ({
  ...pageMetadata(path, language),
  softwareVersion: !path || path.startsWith("docs/") ? releases[0].version : undefined,
  dateModified: !path || path.startsWith("docs/") ? releases[0].date : undefined,
});
export const publishedReleases = releases;
export const languageBootstrap = (path = ""): string => {
  const en = pageMetadata(path, "en");
  const zh = pageMetadata(path, "zh");
  return `(${initializeLanguage.toString()})(${browserLanguage.toString()}, ${JSON.stringify({
    title: { en: en.title, zh: zh.title },
    lang: { en: en.lang, zh: zh.lang },
    socialLocale: { en: en.socialLocale, zh: zh.socialLocale },
    description: {
      en: en.description,
      zh: zh.description,
    },
    socialDescription: {
      en: en.socialDescription,
      zh: zh.socialDescription,
    },
  }).replaceAll("<", "\\u003c")}, ${JSON.stringify(blogLanguage(path))});`;
};

export { default as blogPosts } from "virtual:blog-content";
